//! Remove background and Enhance, which a small program per OS does for the app (spec 14; helper/CONTRACT.md).
//! Only macOS has one so far. Everywhere else the controls are shown, disabled, with the reason.

use std::io::Read;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use image::codecs::png::{CompressionType, FilterType, PngEncoder};
use image::{ExtendedColorType, ImageEncoder};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tauri_plugin_shell::process::CommandEvent;
use tauri_plugin_shell::ShellExt;
use ts_rs::TS;

use crate::pipeline::Image;
use crate::recipe::PixelRect;

/// The error of an Enhance that failed, as a render or a Save shows it. `run_tools` answers
/// `ToolsAnswer::EnhanceFailed` instead, which the webview words itself.
pub const ENHANCE_FAILED: &str = "Enhance failed";
/// Shown whatever went wrong: the system's own words mean nothing to a user (they are on stderr).
const REMOVE_BACKGROUND_FAILED: &str = "Remove background failed";

type Run = dyn Fn(&[&str]) -> Result<Vec<u8>, String> + Send + Sync;

/// Runs one helper command and gives what it wrote to stdout. It blocks, so never call it on the async runtime.
pub struct Helper {
    run: Box<Run>,
    work: Arc<Mutex<Work>>,
}

/// The helper at work on the open image, so that it can be stopped when another one takes its place.
#[derive(Default)]
struct Work {
    /// From then until the worker gets to the new image, whatever is still asked for is for the old one.
    stopped: bool,
    process: Option<Child>,
}

impl Helper {
    /// The one shipped with the app.
    pub fn sidecar(app: AppHandle) -> Self {
        Self::process(move || app.shell().sidecar("sticker-helper").map(Command::from).map_err(|e| e.to_string()))
    }

    /// Runs the program `program` gives, a process per command.
    pub(crate) fn process(program: impl Fn() -> Result<Command, String> + Send + Sync + 'static) -> Self {
        let work: Arc<Mutex<Work>> = Arc::default();
        let theirs = Arc::clone(&work);
        let run = move |args: &[&str]| {
            let mut command = program()?;
            command.args(args).stdin(Stdio::null()).stderr(Stdio::null());
            // Asked once, and the answer is kept: stopping it would leave both tools off for good.
            if args == ["caps"] {
                return command.output().map(|output| output.stdout).map_err(|e| e.to_string());
            }
            let mut stdout = {
                let mut work = theirs.lock().unwrap();
                if work.stopped {
                    return Err("stopped: another image is being opened".into());
                }
                let mut child = command.stdout(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
                let stdout = child.stdout.take().expect("stdout is piped");
                work.process = Some(child);
                stdout
            };
            let mut answer = Vec::new();
            // Ends when the helper does, stopped or not. Read without the lock, so that `stop` gets in.
            let read = stdout.read_to_end(&mut answer);
            let child = theirs.lock().unwrap().process.take();
            // Waited for, so that no zombie stays behind.
            if let Some(mut child) = child {
                child.wait().map_err(|e| e.to_string())?;
            }
            read.map(|_| answer).map_err(|e| e.to_string())
        };
        Helper { run: Box::new(run), work }
    }

    fn stop(&self) {
        let mut work = self.work.lock().unwrap();
        work.stopped = true;
        if let Some(child) = &mut work.process {
            // It fails only when the helper has ended by itself.
            let _ = child.kill();
        }
    }

    fn resume(&self) {
        self.work.lock().unwrap().stopped = false;
    }

    #[cfg(test)]
    pub fn none() -> Self {
        Self::fake(|_| Err("no helper".into()))
    }

    /// A stand-in that runs no process, so there is nothing for `stop` to end.
    #[cfg(test)]
    pub fn fake(run: impl Fn(&[&str]) -> Result<Vec<u8>, String> + Send + Sync + 'static) -> Self {
        Helper { run: Box::new(run), work: Arc::default() }
    }

    /// The command's one JSON object. The helper reports its own failures in it, as `error`.
    fn ask<T: DeserializeOwned>(&self, args: &[&str]) -> Result<T, String> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Answer<T> {
            Failed { error: String },
            Done(T),
        }
        match serde_json::from_slice(&(self.run)(args)?).map_err(|e| format!("The helper's answer to {} makes no sense: {e}", args[0]))? {
            Answer::Failed { error } => Err(error),
            Answer::Done(answer) => Ok(answer),
        }
    }
}

/// The answer to `caps`, as far as the app uses it.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Caps {
    macos: String,
    subject_lift: bool,
    enhance: EnhanceCaps,
}

#[derive(Deserialize)]
struct EnhanceCaps {
    supported: bool,
    model: Option<String>,
}

/// Why each tool can't be used here, as its tooltip says it; `null` when it can.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Tools {
    pub remove_background: Option<String>,
    pub enhance: Option<String>,
    /// Enhance works here, but its model has to be downloaded first.
    pub needs_download: bool,
}

/// What running a Recipe's tools came to, for the webview to settle the change with. Outcomes a user can meet are
/// told apart here; anything else is the command's error.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
#[ts(export)]
pub enum ToolsAnswer {
    /// `trim_box` is what Trim keeps of the result, in its pixels. Without a subject, Remove background has left
    /// the image uncut, and the box is all of it.
    Done { trim_box: PixelRect, subject_found: bool },
    EnhanceFailed,
}

/// The tool a run has just started, so the webview can show which one is at work (spec 7). Only a tool that really
/// runs is told; one whose result is cached is not.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum ToolAtWork {
    Enhance,
    RemoveBackground,
}

/// The helper and what it can do on this computer.
pub struct Toolbox {
    helper: Helper,
    tools: OnceLock<Tools>,
    downloaded: AtomicBool,
}

impl Toolbox {
    pub fn new(helper: Helper) -> Self {
        Toolbox { helper, tools: OnceLock::new(), downloaded: AtomicBool::new(false) }
    }

    /// The first call asks the helper, which takes a moment.
    pub fn tools(&self) -> Tools {
        let tools = self.tools.get_or_init(|| Tools::here(&self.helper)).clone();
        Tools { needs_download: tools.needs_download && !self.downloaded.load(Ordering::Relaxed), ..tools }
    }

    pub fn can_enhance(&self) -> bool {
        let tools = self.tools();
        tools.enhance.is_none() && !tools.needs_download
    }

    /// Another image is about to be opened: ends the helper's work on this one, which may take half a minute, and
    /// refuses more until `resume`.
    pub fn stop(&self) {
        self.helper.stop();
    }

    /// The worker has got to the new image.
    pub fn resume(&self) {
        self.helper.resume();
    }

    /// One on which both tools work, whatever the system the tests run on.
    #[cfg(test)]
    pub fn all_working(helper: Helper) -> Self {
        let tools = Tools { remove_background: None, enhance: None, needs_download: false };
        Toolbox { tools: tools.into(), ..Self::new(helper) }
    }

    pub fn set_downloaded(&self) {
        self.downloaded.store(true, Ordering::Relaxed);
    }

    pub fn enhance(&self, img: &Image, factor: u32) -> Result<Image, String> {
        let out = self.through_files(img, &["enhance", "--factor", &factor.to_string()], |_: serde::de::IgnoredAny| true);
        out.ok().flatten().filter(|out| (out.width, out.height) == (img.width * factor, img.height * factor)).ok_or_else(|| ENHANCE_FAILED.into())
    }

    /// `None` when there is no subject to cut out: a normal result, e.g. of a screenshot. A failure is tried once
    /// more: macOS's text recognition has been seen to fail for a moment and work seconds later.
    pub fn remove_background(&self, img: &Image, keep_text: bool) -> Result<Option<Image>, String> {
        #[derive(Deserialize)]
        struct Found {
            subjects: u32,
        }
        let args = if keep_text { &["remove-background", "--keep-text"][..] } else { &["remove-background"] };
        let cut_out = || match self.through_files(img, args, |found: Found| found.subjects > 0) {
            Ok(Some(out)) if (out.width, out.height) != (img.width, img.height) => Err(REMOVE_BACKGROUND_FAILED.into()),
            answer => answer,
        };
        cut_out().or_else(|_| cut_out()).map_err(|_| REMOVE_BACKGROUND_FAILED.into())
    }

    /// Hands `img` to a helper command as a PNG file and reads the one it writes, if its answer says it wrote one.
    /// The folder and its files go when this returns, however it does.
    fn through_files<T: DeserializeOwned>(&self, img: &Image, args: &[&str], written: impl FnOnce(T) -> bool) -> Result<Option<Image>, String> {
        let folder = tempfile::tempdir().map_err(|e| e.to_string())?;
        let [input, output] = ["in.png", "out.png"].map(|name| folder.path().join(name));
        write_png(img, &input)?;
        let paths = ["--in", utf8(&input)?, "--out", utf8(&output)?];
        let answer = self.helper.ask(&[args, &paths].concat()).inspect_err(|e| eprintln!("the helper failed at {args:?}: {e}"))?;
        if !written(answer) {
            return Ok(None);
        }
        Ok(Some(image::open(&output).map_err(|e| e.to_string())?.into_rgba8().into()))
    }
}

fn utf8(path: &Path) -> Result<&str, String> {
    path.to_str().ok_or_else(|| "The folder for temporary files has a name that can't be used".into())
}

/// Hardly compressed: the file lives for a moment, and up to 4096 px a side would take long.
fn write_png(img: &Image, path: &Path) -> Result<(), String> {
    let file = std::fs::File::create(path).map_err(|e| e.to_string())?;
    PngEncoder::new_with_quality(std::io::BufWriter::new(file), CompressionType::Fast, FilterType::Up)
        .write_image(&img.rgba, img.width, img.height, ExtendedColorType::Rgba8)
        .map_err(|e| e.to_string())
}

/// A line of `enhance-download`.
#[derive(Debug, PartialEq, Deserialize)]
#[serde(untagged)]
enum Line {
    Progress { progress: f64 },
    Failed { error: String },
    Done { done: bool },
}

/// Downloads the Enhance model in a process of its own (spec 6.8), telling `progress` how far it is, 0 to 1.
pub async fn download_model(app: &AppHandle, progress: impl Fn(f64)) -> Result<(), String> {
    let (mut events, _child) =
        app.shell().sidecar("sticker-helper").and_then(|c| c.arg("enhance-download").spawn()).map_err(|e| e.to_string())?;
    while let Some(event) = events.recv().await {
        let CommandEvent::Stdout(line) = event else { continue };
        match serde_json::from_slice(&line) {
            Ok(Line::Progress { progress: share }) => progress(share),
            Ok(Line::Done { .. }) => return Ok(()),
            Ok(Line::Failed { error }) => return Err(error),
            Err(_) => {}
        }
    }
    Err("the download stopped".into())
}

impl Tools {
    fn here(helper: &Helper) -> Self {
        if cfg!(target_os = "macos") { Self::from_caps(helper.ask(&["caps"])) } else { Self::without_helper() }
    }

    fn without_helper() -> Self {
        let reason = Some("Uses Apple's on-device tools, unavailable on this OS".to_string());
        Tools { remove_background: reason.clone(), enhance: reason, needs_download: false }
    }

    fn from_caps(caps: Result<Caps, String>) -> Self {
        let caps = match caps {
            Ok(caps) => caps,
            Err(e) => {
                // It is built for macOS 14, so on an older one it doesn't start at all.
                eprintln!("the helper didn't answer caps: {e}");
                let reason = |version| Some(format!("Apple's tools didn't start. They need macOS {version} or later"));
                return Tools { remove_background: reason(14), enhance: reason(26), needs_download: false };
            }
        };
        let major: u32 = caps.macos.split('.').next().and_then(|v| v.parse().ok()).unwrap_or(0);
        let unless = |works: bool, needs: u32| {
            (!works).then(|| if major < needs { format!("Needs macOS {needs} or later") } else { "Not supported on this Mac".into() })
        };
        Tools {
            remove_background: unless(caps.subject_lift, 14),
            enhance: unless(caps.enhance.supported, 26),
            needs_download: caps.enhance.supported && caps.enhance.model.as_deref() != Some("ready"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answering(json: &'static str) -> Helper {
        Helper::fake(move |_| Ok(json.into()))
    }

    fn tools(json: &'static str) -> (Option<String>, Option<String>) {
        let Tools { remove_background, enhance, .. } = Tools::from_caps(answering(json).ask(&["caps"]));
        (remove_background, enhance)
    }

    #[test]
    fn every_mac_gets_its_own_reason() {
        let because = |reason: &str| Some(reason.to_string());
        assert_eq!(tools(r#"{"macos":"27.3","subjectLift":true,"enhance":{"supported":true,"model":"ready"}}"#), (None, None));
        let old = tools(r#"{"macos":"15.6","subjectLift":true,"enhance":{"supported":false}}"#);
        assert_eq!(old, (None, because("Needs macOS 26 or later")));
        let weak = tools(r#"{"macos":"26.1","subjectLift":true,"enhance":{"supported":false}}"#);
        assert_eq!(weak, (None, because("Not supported on this Mac")));
        for broken in ["", r#"{"error":"no","code":1}"#] {
            let (remove_background, enhance) = tools(broken);
            assert!(remove_background.unwrap().ends_with("macOS 14 or later"));
            assert!(enhance.unwrap().ends_with("macOS 26 or later"));
        }
    }

    #[test]
    fn other_systems_say_why_and_never_ask_the_helper() {
        let reason = Some("Uses Apple's on-device tools, unavailable on this OS".to_string());
        assert_eq!(Tools::without_helper(), Tools { remove_background: reason.clone(), enhance: reason, needs_download: false });
        #[cfg(not(target_os = "macos"))]
        assert_eq!(Tools::here(&Helper::fake(|_| panic!("there is no helper here"))), Tools::without_helper());
    }

    #[test]
    fn enhance_waits_for_its_model() {
        let toolbox = |json| Toolbox { tools: Tools::from_caps(answering(json).ask(&["caps"])).into(), ..Toolbox::new(answering(json)) };
        assert!(toolbox(r#"{"macos":"26.0","subjectLift":true,"enhance":{"supported":true,"model":"ready"}}"#).can_enhance());
        let missing = toolbox(r#"{"macos":"26.0","subjectLift":true,"enhance":{"supported":true,"model":"downloadRequired"}}"#);
        assert!(missing.tools().needs_download && !missing.can_enhance());
        missing.set_downloaded();
        assert!(missing.can_enhance());
    }

    #[test]
    fn remove_background_is_tried_twice_and_never_shows_the_system_s_own_words() {
        let failing = |times: u32| {
            let asked = Mutex::new(0);
            Toolbox::new(Helper::fake(move |args| {
                let mut asked = asked.lock().unwrap();
                *asked += 1;
                if *asked <= times {
                    return Ok(br#"{"error":"CRImageReaderError error 1.","code":1}"#.into());
                }
                std::fs::copy(args[args.len() - 3], args[args.len() - 1]).unwrap();
                Ok(br#"{"subjects":1}"#.into())
            }))
        };
        let img = Image::new(2, 1, vec![9; 8]);
        assert_eq!(failing(1).remove_background(&img, true), Ok(Some(img.clone())));
        assert_eq!(failing(2).remove_background(&img, true), Err("Remove background failed".into()));
    }

    #[test]
    fn download_lines_can_be_read() {
        let line = |json: &str| serde_json::from_str::<Line>(json).unwrap();
        assert_eq!(line(r#"{"progress":0.42}"#), Line::Progress { progress: 0.42 });
        assert_eq!(line(r#"{"progress":1}"#), Line::Progress { progress: 1.0 });
        assert_eq!(line(r#"{"done":true}"#), Line::Done { done: true });
        assert_eq!(line(r#"{"code":-1,"error":"offline"}"#), Line::Failed { error: "offline".into() });
    }

    #[cfg(unix)]
    #[test]
    fn stop_ends_the_helper_at_work_and_refuses_more_until_resumed() {
        // A stand-in that sleeps on `remove-background`, noting the folder it was given, and answers anything else.
        let notes = tempfile::tempdir().unwrap();
        let note = notes.path().join("in");
        let script = format!(r#"if [ "$1" = remove-background ]; then echo "$3" > '{}'; exec sleep 30; fi; echo '{{"subjects":0}}'"#, note.display());
        let toolbox = Arc::new(Toolbox::new(Helper::process(move || {
            let mut command = Command::new("/bin/sh");
            command.args(["-c", &script, "stand-in"]);
            Ok(command)
        })));
        let img = Image::new(2, 2, vec![255; 16]);
        let (theirs, picture) = (Arc::clone(&toolbox), img.clone());
        let started = std::time::Instant::now();
        let at_work = std::thread::spawn(move || theirs.remove_background(&picture, false));
        let input = loop {
            match std::fs::read_to_string(&note) {
                Ok(path) if path.ends_with('\n') => break std::path::PathBuf::from(path.trim()),
                _ => std::thread::sleep(std::time::Duration::from_millis(5)),
            }
        };
        assert!(input.exists());
        toolbox.stop();
        assert!(at_work.join().unwrap().is_err());
        assert!(started.elapsed().as_secs() < 10);
        assert!(!input.parent().unwrap().exists(), "the temporary files stayed");
        // What is still waiting for the old image doesn't start at all.
        assert!(toolbox.helper.ask::<serde_json::Value>(&["enhance"]).unwrap_err().starts_with("stopped"));
        // `caps` is never stopped.
        assert!(toolbox.helper.ask::<serde_json::Value>(&["caps"]).is_ok());
        toolbox.resume();
        assert!(toolbox.helper.ask::<serde_json::Value>(&["enhance"]).is_ok());
    }

    /// These run the helper itself, as `build.rs` compiled it.
    #[cfg(target_os = "macos")]
    mod with_the_helper {
        use super::*;

        fn helper() -> Helper {
            let path = concat!(env!("CARGO_MANIFEST_DIR"), "/", env!("STICKER_HELPER"));
            Helper::process(move || Ok(Command::new(path)))
        }

        #[test]
        fn caps_can_be_read() {
            let caps: Caps = helper().ask(&["caps"]).unwrap();
            assert!(caps.subject_lift);
            assert!(caps.macos.split('.').next().unwrap().parse::<u32>().unwrap() >= 14);
        }

        /// A light disc with a dark face on a green ground: a subject Vision finds, drawn by us.
        fn picture(side: u32) -> Image {
            let s = side as f32;
            let within = |x: f32, y: f32, cx: f32, cy: f32, r: f32| (x / s - cx).hypot(y / s - cy) < r;
            let pixel = |i: u32| {
                let (x, y) = ((i % side) as f32, (i / side) as f32);
                match () {
                    _ if within(x, y, 0.4, 0.45, 0.05) || within(x, y, 0.6, 0.45, 0.05) || within(x, y, 0.5, 0.63, 0.07) => [30, 20, 20, 255],
                    _ if within(x, y, 0.5, 0.5, 0.3) => [250, 220, 60, 255],
                    _ => [40, 120, 70, 255],
                }
            };
            Image::new(side, side, (0..side * side).flat_map(pixel).collect())
        }

        #[test]
        fn remove_background_keeps_the_subject_and_its_colours() {
            let img = picture(400);
            let cut = Toolbox::new(helper()).remove_background(&img, false).unwrap().unwrap();
            let at = |img: &Image, x: usize, y: usize| <[u8; 4]>::try_from(&img.rgba[(y * 400 + x) * 4..][..4]).unwrap();
            assert_eq!(at(&cut, 5, 5)[3], 0);
            assert_eq!(at(&cut, 200, 120), at(&img, 200, 120));
            let flat = Image::new(60, 60, [200, 200, 200, 255].repeat(3600));
            assert_eq!(Toolbox::new(helper()).remove_background(&flat, false), Ok(None));
        }

        #[test]
        fn enhance_gives_every_factor_and_refuses_what_it_cannot_do() {
            let toolbox = Toolbox::new(helper());
            if !toolbox.can_enhance() {
                eprintln!("skipped: no Enhance on this Mac");
                return;
            }
            for factor in [2, 4, 8, 16] {
                let out = toolbox.enhance(&picture(40), factor).unwrap();
                assert_eq!((out.width, out.height), (40 * factor, 40 * factor));
                // The same picture: as light as before in every colour.
                let mean = |img: &Image, c: usize| img.rgba.iter().skip(c).step_by(4).map(|v| f64::from(*v)).sum::<f64>() / f64::from(img.width * img.height);
                for c in 0..3 {
                    let (before, after) = (mean(&picture(40), c), mean(&out, c));
                    assert!((before - after).abs() < 5.0, "{factor}×: {before} {after}");
                }
            }
            assert_eq!(toolbox.enhance(&picture(257), 8).unwrap_err(), ENHANCE_FAILED);
            // Apple's scaler answers black for a side under 4 px, without an error.
            assert_eq!(toolbox.enhance(&Image::new(3, 60, [200, 200, 200, 255].repeat(180)), 4).unwrap_err(), ENHANCE_FAILED);
        }

        #[test]
        fn a_wrong_command_and_a_missing_file_are_errors() {
            let ask = |args: &[&str]| helper().ask::<serde_json::Value>(args).unwrap_err();
            assert!(ask(&["dance"]).starts_with("Unknown command"));
            assert!(ask(&["remove-background", "--in", "/nowhere.png", "--out", "/nowhere-2.png"]).starts_with("Can't read"));
            assert_eq!(ask(&["remove-background", "--out", "/nowhere.png"]), "--in is missing");
        }
    }
}
