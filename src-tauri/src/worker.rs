//! The one background worker that runs every Rust job (spec 13.5).
//!
//! It owns the Pipeline, so the cache needs no locks. Renders wait in a single slot: a new one replaces
//! one that has not started yet, and the replaced job answers `SUPERSEDED`. So the UI never waits on
//! stale work. Jobs that must not be lost (an import) wait in a queue of their own, which goes first.
//! A job that has started always finishes; one that panics answers `PANICKED` and the worker carries on.

use std::collections::VecDeque;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::thread;

use crate::pipeline::Pipeline;

/// The error a replaced job answers with. The webview ignores it.
pub const SUPERSEDED: &str = "superseded";
/// The error a job that panicked answers with. An import words it for its file.
pub const PANICKED: &str = "Something went wrong while processing the image.";

struct Job {
    run: Box<dyn FnOnce(&mut Pipeline) + Send>,
    supersede: Box<dyn FnOnce() + Send>,
}

#[derive(Default)]
struct Waiting {
    kept: VecDeque<Job>,
    latest: Option<Job>,
}

type Shared = Arc<(Mutex<Waiting>, Condvar)>;

pub struct Worker {
    shared: Shared,
}

impl Worker {
    pub fn spawn(mut pipeline: Pipeline) -> Self {
        let shared: Shared = Arc::default();
        let theirs = Arc::clone(&shared);
        thread::Builder::new()
            .name("pixel-worker".into())
            .spawn(move || {
                let (lock, ready) = &*theirs;
                loop {
                    let job = {
                        let mut waiting = lock.lock().unwrap();
                        loop {
                            let next = waiting.kept.pop_front().or_else(|| waiting.latest.take());
                            match next {
                                Some(job) => break job,
                                None => waiting = ready.wait(waiting).unwrap(),
                            }
                        }
                    };
                    (job.run)(&mut pipeline);
                }
            })
            .expect("could not start the pixel worker");
        Worker { shared }
    }

    /// Queues `f`, replacing any `request` that has not started. The receiver gets `f`'s result or `SUPERSEDED`.
    pub fn request<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Pipeline) -> Result<T, String> + Send + 'static,
    ) -> mpsc::Receiver<Result<T, String>> {
        let (job, rx) = job(f);
        let (lock, ready) = &*self.shared;
        let replaced = lock.lock().unwrap().latest.replace(job);
        ready.notify_one();
        if let Some(old) = replaced {
            (old.supersede)();
        }
        rx
    }

    /// Queues `f` ahead of any waiting `request`. It always runs.
    pub fn request_kept<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Pipeline) -> Result<T, String> + Send + 'static,
    ) -> mpsc::Receiver<Result<T, String>> {
        let (job, rx) = job(f);
        let (lock, ready) = &*self.shared;
        lock.lock().unwrap().kept.push_back(job);
        ready.notify_one();
        rx
    }
}

/// Waits for a job's answer without blocking the async runtime.
pub async fn answer<T: Send + 'static>(rx: mpsc::Receiver<Result<T, String>>) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || rx.recv().map_err(|e| e.to_string())?).await.map_err(|e| e.to_string())?
}

fn job<T: Send + 'static>(f: impl FnOnce(&mut Pipeline) -> Result<T, String> + Send + 'static) -> (Job, mpsc::Receiver<Result<T, String>>) {
    let (tx, rx) = mpsc::channel();
    let tx_superseded = tx.clone();
    let job = Job {
        run: Box::new(move |p| {
            // A decoder can panic on a corrupt file. The Pipeline is still sound afterwards: `render` caches a
            // stage only once it has succeeded, and an import calls `load` only after everything that can fail.
            let result = catch_unwind(AssertUnwindSafe(|| f(p))).unwrap_or_else(|_| Err(PANICKED.into()));
            let _ = tx.send(result);
        }),
        supersede: Box::new(move || {
            let _ = tx_superseded.send(Err(SUPERSEDED.into()));
        }),
    };
    (job, rx)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Barrier;
    use std::time::Duration;

    #[test]
    fn runs_a_job() {
        let w = Worker::spawn(Pipeline::default());
        assert_eq!(w.request(|_| Ok(7)).recv().unwrap(), Ok(7));
    }

    #[test]
    fn a_panicking_job_answers_with_an_error_and_the_worker_carries_on() {
        let w = Worker::spawn(Pipeline::default());
        let crash = |_: &mut Pipeline| -> Result<i32, String> { panic!("a job that panics, on purpose") };
        let wait = |rx: mpsc::Receiver<Result<i32, String>>| rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(wait(w.request(crash)), Err(PANICKED.to_string()));
        assert_eq!(wait(w.request(|_| Ok(1))), Ok(1));
        assert_eq!(wait(w.request_kept(crash)), Err(PANICKED.to_string()));
        assert_eq!(wait(w.request_kept(|_| Ok(2))), Ok(2));
    }

    #[test]
    fn only_the_latest_waiting_job_runs() {
        let w = Worker::spawn(Pipeline::default());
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

    #[test]
    fn a_kept_job_is_never_replaced_and_goes_first() {
        let w = Worker::spawn(Pipeline::default());
        let started = Arc::new(Barrier::new(2));
        let release = Arc::new(Barrier::new(2));
        let (s, r) = (Arc::clone(&started), Arc::clone(&release));
        let busy = w.request(move |_| {
            s.wait();
            r.wait();
            Ok(())
        });
        started.wait();
        let order = Arc::new(Mutex::new(Vec::new()));
        let log = |name: &'static str| {
            let order = Arc::clone(&order);
            move |_: &mut Pipeline| {
                order.lock().unwrap().push(name);
                Ok(())
            }
        };
        let render = w.request(log("render"));
        let import = w.request_kept(log("import"));
        let newer = w.request(log("newer render"));
        release.wait();
        busy.recv().unwrap().unwrap();
        assert_eq!(import.recv_timeout(Duration::from_secs(5)).unwrap(), Ok(()));
        assert_eq!(newer.recv_timeout(Duration::from_secs(5)).unwrap(), Ok(()));
        assert_eq!(render.recv().unwrap(), Err(SUPERSEDED.to_string()));
        assert_eq!(*order.lock().unwrap(), ["import", "newer render"]);
    }
}
