//! Settings kept between launches (spec 10), in a JSON file in the app's config folder.
//! There is no Settings window: they are changed in the View menu (`menu.rs`).

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Wry};
use tauri_plugin_store::{Store, StoreExt};
use ts_rs::TS;

const FILE: &str = "settings.json";
const SCROLL_ZOOM: &str = "scrollZoom";
const SNAP_DISTANCE: &str = "snapDistance";
const SAVE_FOLDER: &str = "saveFolder";

/// The choices for `Settings::snap_distance`, in screen pixels.
pub const SNAP_DISTANCES: [u32; 4] = [4, 8, 12, 16];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum ScrollZoom {
    /// A wheel mouse zooms, a trackpad pans.
    Automatic,
    /// Scrolling always pans; Cmd+scroll zooms.
    Manual,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Settings {
    pub scroll_zoom: ScrollZoom,
    /// How near a dragged edge must come before it snaps, in screen pixels.
    pub snap_distance: u32,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { scroll_zoom: ScrollZoom::Automatic, snap_distance: 8 }
    }
}

/// Opened by the file's full path: the plugin would put a bare name in the app data folder, which on Linux is
/// not the config folder.
fn store(app: &AppHandle) -> Result<Arc<Store<Wry>>, String> {
    let path = app.path().app_config_dir().map_err(|e| e.to_string())?.join(FILE);
    app.store(path).map_err(|e| e.to_string())
}

/// The saved settings. Anything missing, unreadable or out of range gets its default.
pub fn load(app: &AppHandle) -> Settings {
    fn read<T: DeserializeOwned>(value: Option<serde_json::Value>) -> Option<T> {
        serde_json::from_value(value?).ok()
    }
    let default = Settings::default();
    let Ok(store) = store(app) else { return default };
    Settings {
        scroll_zoom: read(store.get(SCROLL_ZOOM)).unwrap_or(default.scroll_zoom),
        snap_distance: read(store.get(SNAP_DISTANCE)).filter(|d| SNAP_DISTANCES.contains(d)).unwrap_or(default.snap_distance),
    }
}

/// The store plugin writes the file itself, a moment later and on exit.
pub fn save(app: &AppHandle, settings: Settings) -> Result<(), String> {
    let store = store(app)?;
    store.set(SCROLL_ZOOM, serde_json::json!(settings.scroll_zoom));
    store.set(SNAP_DISTANCE, settings.snap_distance);
    Ok(())
}

/// Where the Save dialog starts: the folder last saved in, else the one the Source Image came from, else
/// Downloads (a pasted image has no folder). A folder that is gone is skipped.
pub fn save_folder(app: &AppHandle, source: Option<&Path>) -> Result<PathBuf, String> {
    let last = store(app).ok().and_then(|store| store.get(SAVE_FOLDER));
    let last = last.as_ref().and_then(|folder| folder.as_str()).map(Path::new);
    first_folder([last, source.and_then(Path::parent)])
        .map_or_else(|| app.path().download_dir().or_else(|_| app.path().home_dir()).map_err(|e| e.to_string()), Ok)
}

/// The first of these that is still there.
fn first_folder(folders: [Option<&Path>; 2]) -> Option<PathBuf> {
    folders.into_iter().flatten().find(|folder| folder.is_dir()).map(Path::to_path_buf)
}

pub fn set_save_folder(app: &AppHandle, folder: &str) -> Result<(), String> {
    store(app)?.set(SAVE_FOLDER, folder);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_last_folder_comes_first_then_the_sources_and_a_missing_one_is_skipped() {
        let (last, source) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let gone = last.path().join("gone");
        let (last, source) = (Some(last.path()), Some(source.path()));
        assert_eq!(first_folder([last, source]).as_deref(), last);
        assert_eq!(first_folder([None, source]).as_deref(), source);
        assert_eq!(first_folder([Some(&gone), source]).as_deref(), source);
        assert_eq!(first_folder([Some(&gone), None]), None);
    }
}
