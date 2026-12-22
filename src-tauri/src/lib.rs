mod clipboard;
mod import;
mod pipeline;
mod recipe;
mod suggestion;
mod worker;

use std::path::Path;

use serde::Serialize;
use tauri::ipc::Response;
use tauri::menu::{Menu, MenuItem, MenuItemKind};
use tauri::{AppHandle, Emitter, State, Wry};
use ts_rs::TS;

use clipboard::ClipboardContents;
use pipeline::Source;
use recipe::{Output, Recipe};
use worker::Worker;

/// Shown as the file name of a pasted image, and later its default save name (spec 4.1).
const PASTED_NAME: &str = "Pasted image";

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct OpenedImage {
    /// Every `render` names the image it is for, so a late one can't draw the wrong image.
    pub id: u32,
    pub file_name: String,
    pub width: u32,
    pub height: u32,
    pub frame_count: u32,
    pub suggestions: Suggestions,
    /// Neutral notes for the notice strip.
    pub notes: Vec<String>,
}

/// The Suggestion for each output, so the toolbar switch needs no round trip.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Suggestions {
    pub sticker: Recipe,
    pub pack_icon: Recipe,
}

async fn open(
    worker: &Worker,
    name: String,
    extension: Option<String>,
    read: impl FnOnce(&str) -> Result<Vec<u8>, String> + Send + 'static,
) -> Result<OpenedImage, String> {
    let rx = worker.request_kept(move |pipeline| {
        let imported = import::decode(&name, extension.as_deref(), &read(&name)?)?;
        let first = imported.frames[0].clone();
        let content = pipeline::trim(&first);
        let suggest = |output| suggestion::suggest(content.width, content.height, output);
        let suggestions = Suggestions { sticker: suggest(Output::Sticker), pack_icon: suggest(Output::PackIcon) };
        let frame_count = imported.frames.len() as u32;
        let id = pipeline.load(Source { frames: imported.frames });
        Ok(OpenedImage { id, file_name: name, width: first.width, height: first.height, frame_count, suggestions, notes: imported.notes })
    });
    worker::answer(rx).await
}

#[tauri::command]
async fn open_file(worker: State<'_, Worker>, path: String) -> Result<OpenedImage, String> {
    let file = Path::new(&path);
    let name = file.file_name().map_or_else(|| path.clone(), |n| n.to_string_lossy().into_owned());
    let extension = file.extension().map(|e| e.to_string_lossy().into_owned());
    open(&worker, name, extension, move |name| import::read_file(Path::new(&path), name)).await
}

/// What a paste would open. Separate from opening it, so 'Discard changes?' is only asked when there is an image.
#[tauri::command]
async fn clipboard_contents() -> Result<ClipboardContents, String> {
    clipboard::contents()
}

#[tauri::command]
async fn open_clipboard_image(worker: State<'_, Worker>) -> Result<OpenedImage, String> {
    open(&worker, PASTED_NAME.into(), None, |_| clipboard::image_bytes()).await
}

/// The content at its drawn size as raw RGBA over the binary IPC channel (spec 13.4):
/// 4 bytes width, 4 bytes height (little-endian u32), then width × height × 4 bytes of straight RGBA.
#[tauri::command]
async fn render(worker: State<'_, Worker>, image_id: u32, recipe: Recipe) -> Result<Response, String> {
    let rx = worker.request(move |pipeline| {
        if pipeline.image_id() != image_id {
            return Err(worker::SUPERSEDED.into());
        }
        pipeline.render(&recipe)
    });
    let img = worker::answer(rx).await?;
    let mut bytes = Vec::with_capacity(8 + img.rgba.len());
    bytes.extend_from_slice(&img.width.to_le_bytes());
    bytes.extend_from_slice(&img.height.to_le_bytes());
    bytes.extend_from_slice(&img.rgba);
    Ok(Response::new(bytes))
}

const MENU_OPEN: &str = "open";

/// Tauri's default menu plus the app's own items. Edit › Paste stays the system one: it reaches the
/// webview as a normal paste, which handles text boxes and images alike.
fn menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::default(app)?;
    for item in menu.items()? {
        if let MenuItemKind::Submenu(submenu) = item
            && submenu.text()? == "File" {
                submenu.prepend(&MenuItem::with_id(app, MENU_OPEN, "Open…", true, Some("CmdOrCtrl+O"))?)?;
            }
    }
    Ok(menu)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .menu(menu)
        .on_menu_event(|app, event| {
            if event.id() == MENU_OPEN {
                let _ = app.emit("menu-open", ());
            }
        })
        .manage(Worker::spawn())
        .invoke_handler(tauri::generate_handler![open_file, clipboard_contents, open_clipboard_image, render])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
