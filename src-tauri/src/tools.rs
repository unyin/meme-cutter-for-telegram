//! Remove background and Enhance, which a small program per OS does for the app (spec 14; helper/CONTRACT.md).
//! Only macOS has one so far. Everywhere else the controls are shown, disabled, with the reason.

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tauri_plugin_shell::ShellExt;
use ts_rs::TS;

type Run = dyn Fn(&[&str]) -> Result<Vec<u8>, String> + Send + Sync;

/// Runs one helper command and gives what it wrote to stdout. It blocks, so never call it on the async runtime.
pub struct Helper(Box<Run>);

impl Helper {
    /// The one shipped with the app.
    pub fn sidecar(app: AppHandle) -> Self {
        Helper(Box::new(move |args| {
            let command = app.shell().sidecar("sticker-helper").map_err(|e| e.to_string())?.args(args);
            let output = tauri::async_runtime::block_on(command.output()).map_err(|e| e.to_string())?;
            Ok(output.stdout)
        }))
    }

    /// The command's one JSON object. The helper reports its own failures in it, as `error`.
    fn ask<T: DeserializeOwned>(&self, args: &[&str]) -> Result<T, String> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Answer<T> {
            Failed { error: String },
            Done(T),
        }
        match serde_json::from_slice(&(self.0)(args)?).map_err(|e| format!("The helper's answer to {} makes no sense: {e}", args[0]))? {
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
}

/// Why each tool can't be used here, as its tooltip says it; `null` when it can.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Tools {
    pub remove_background: Option<String>,
    pub enhance: Option<String>,
}

impl Tools {
    pub fn here(helper: &Helper) -> Self {
        if cfg!(target_os = "macos") { Self::from_caps(helper.ask(&["caps"])) } else { Self::without_helper() }
    }

    fn without_helper() -> Self {
        let reason = Some("Uses Apple's on-device tools, unavailable on this OS".to_string());
        Tools { remove_background: reason.clone(), enhance: reason }
    }

    fn from_caps(caps: Result<Caps, String>) -> Self {
        let caps = match caps {
            Ok(caps) => caps,
            Err(e) => {
                // It is built for macOS 14, so on an older one it doesn't start at all.
                eprintln!("the helper didn't answer caps: {e}");
                let reason = |version| Some(format!("Apple's tools didn't start. They need macOS {version} or later"));
                return Tools { remove_background: reason(14), enhance: reason(26) };
            }
        };
        let major: u32 = caps.macos.split('.').next().and_then(|v| v.parse().ok()).unwrap_or(0);
        let unless = |works: bool, needs: u32| {
            (!works).then(|| if major < needs { format!("Needs macOS {needs} or later") } else { "Not supported on this Mac".into() })
        };
        Tools { remove_background: unless(caps.subject_lift, 14), enhance: unless(caps.enhance.supported, 26) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answering(json: &'static str) -> Helper {
        Helper(Box::new(move |_| Ok(json.into())))
    }

    fn tools(json: &'static str) -> (Option<String>, Option<String>) {
        let Tools { remove_background, enhance } = Tools::from_caps(answering(json).ask(&["caps"]));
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
        assert_eq!(Tools::without_helper(), Tools { remove_background: reason.clone(), enhance: reason });
        #[cfg(not(target_os = "macos"))]
        assert_eq!(Tools::here(&Helper(Box::new(|_| panic!("there is no helper here")))), Tools::without_helper());
    }

    /// These run the helper itself, as `build.rs` compiled it.
    #[cfg(target_os = "macos")]
    mod with_the_helper {
        use super::*;

        fn helper() -> Helper {
            let path = concat!(env!("CARGO_MANIFEST_DIR"), "/", env!("STICKER_HELPER"));
            Helper(Box::new(move |args| std::process::Command::new(path).args(args).output().map(|o| o.stdout).map_err(|e| e.to_string())))
        }

        #[test]
        fn caps_can_be_read() {
            let caps: Caps = helper().ask(&["caps"]).unwrap();
            assert!(caps.subject_lift);
            assert!(caps.macos.split('.').next().unwrap().parse::<u32>().unwrap() >= 14);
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
