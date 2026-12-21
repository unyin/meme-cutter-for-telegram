//! The one background worker that runs every Rust job (spec 13.5).
//!
//! It owns the Pipeline, so the cache needs no locks. Jobs wait in a single slot: a new job replaces
//! one that has not started yet, and the replaced job answers `SUPERSEDED`. So the UI never waits on
//! stale work. A job that has started always finishes.

use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::thread;

use crate::pipeline::Pipeline;

/// The error a replaced job answers with. The webview ignores it.
pub const SUPERSEDED: &str = "superseded";

struct Job {
    run: Box<dyn FnOnce(&mut Pipeline) + Send>,
    supersede: Box<dyn FnOnce() + Send>,
}

type Slot = Arc<(Mutex<Option<Job>>, Condvar)>;

pub struct Worker {
    slot: Slot,
}

impl Worker {
    pub fn spawn() -> Self {
        let slot: Slot = Arc::new((Mutex::new(None), Condvar::new()));
        let theirs = Arc::clone(&slot);
        thread::Builder::new()
            .name("pixel-worker".into())
            .spawn(move || {
                let mut pipeline = Pipeline::default();
                let (lock, ready) = &*theirs;
                loop {
                    let job = {
                        let mut pending = lock.lock().unwrap();
                        loop {
                            match pending.take() {
                                Some(job) => break job,
                                None => pending = ready.wait(pending).unwrap(),
                            }
                        }
                    };
                    (job.run)(&mut pipeline);
                }
            })
            .expect("could not start the pixel worker");
        Worker { slot }
    }

    /// Queues `f`, replacing any job that has not started. The receiver gets `f`'s result or `SUPERSEDED`.
    pub fn request<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Pipeline) -> Result<T, String> + Send + 'static,
    ) -> mpsc::Receiver<Result<T, String>> {
        let (tx, rx) = mpsc::channel();
        let tx_superseded = tx.clone();
        let job = Job {
            run: Box::new(move |p| {
                let _ = tx.send(f(p));
            }),
            supersede: Box::new(move || {
                let _ = tx_superseded.send(Err(SUPERSEDED.into()));
            }),
        };
        let (lock, ready) = &*self.slot;
        let replaced = lock.lock().unwrap().replace(job);
        ready.notify_one();
        if let Some(old) = replaced {
            (old.supersede)();
        }
        rx
    }

    /// `request`, awaited without blocking the async runtime.
    pub async fn run<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Pipeline) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        let rx = self.request(f);
        tauri::async_runtime::spawn_blocking(move || rx.recv().map_err(|e| e.to_string())?)
            .await
            .map_err(|e| e.to_string())?
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Barrier;
    use std::time::Duration;

    #[test]
    fn runs_a_job() {
        let w = Worker::spawn();
        assert_eq!(w.request(|_| Ok(7)).recv().unwrap(), Ok(7));
    }

    #[test]
    fn only_the_latest_waiting_job_runs() {
        let w = Worker::spawn();
        let started = Arc::new(Barrier::new(2));
        let release = Arc::new(Barrier::new(2));
        let (s, r) = (Arc::clone(&started), Arc::clone(&release));
        let busy = w.request(move |_| {
            s.wait();
            r.wait();
            Ok("busy")
        });
        started.wait(); // the worker is now inside the first job
        let stale = w.request(|_| Ok("stale"));
        let latest = w.request(|_| Ok("latest"));
        release.wait();
        assert_eq!(busy.recv().unwrap(), Ok("busy"));
        assert_eq!(stale.recv_timeout(Duration::from_secs(5)).unwrap(), Err(SUPERSEDED.to_string()));
        assert_eq!(latest.recv_timeout(Duration::from_secs(5)).unwrap(), Ok("latest"));
    }
}
