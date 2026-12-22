//! Settings kept between launches (spec 10), in a JSON file in the app's config folder.
//! There is no Settings window: they are changed in the View menu (`menu.rs`).

use std::path::PathBuf;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_store::StoreExt;
use ts_rs::TS;

const FILE: &str = "settings.json";
const SCROLL_ZOOM: &str = "scrollZoom";
const SNAP_DISTANCE: &str = "snapDistance";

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

/// The file's full path: the plugin would put a bare name in the app data folder, which on Linux is not the
/// config folder.
fn file(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(app.path().app_config_dir()?.join(FILE))
}

/// The saved settings. Anything missing, unreadable or out of range gets its default.
pub fn load(app: &AppHandle) -> Settings {
    fn read<T: DeserializeOwned>(value: Option<serde_json::Value>) -> Option<T> {
        serde_json::from_value(value?).ok()
    }
    let default = Settings::default();
    let Some(store) = file(app).ok().and_then(|path| app.store(path).ok()) else { return default };
    Settings {
        scroll_zoom: read(store.get(SCROLL_ZOOM)).unwrap_or(default.scroll_zoom),
        snap_distance: read(store.get(SNAP_DISTANCE)).filter(|d| SNAP_DISTANCES.contains(d)).unwrap_or(default.snap_distance),
    }
}

/// The store plugin writes the file itself, a moment later and on exit.
pub fn save(app: &AppHandle, settings: Settings) -> Result<(), String> {
    let path = file(app).map_err(|e| e.to_string())?;
    let store = app.store(path).map_err(|e| e.to_string())?;
    store.set(SCROLL_ZOOM, serde_json::json!(settings.scroll_zoom));
    store.set(SNAP_DISTANCE, settings.snap_distance);
    Ok(())
}
