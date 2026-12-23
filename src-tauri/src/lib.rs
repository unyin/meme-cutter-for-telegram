mod clipboard;
mod encode;
mod enhance;
mod import;
mod menu;
mod pipeline;
mod recipe;
mod save;
mod scroll;
mod settings;
mod suggestion;
mod tools;
mod worker;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tauri::ipc::{Channel, Response};
use tauri::{AppHandle, Manager, State};
use ts_rs::TS;

use clipboard::ClipboardContents;
use encode::Format;
use pipeline::{Pipeline, Source};
use recipe::{Output, PixelRect, Recipe};
use save::{EncodedFile, Files, SaveResult, Wanted};
use settings::Settings;
use tools::{Helper, Toolbox, Tools};
use worker::Worker;

/// Shown as the file name of a pasted image, and its default save name (spec 4.1).
const PASTED_NAME: &str = "Pasted image";

/// The file the open image came from; `None` for a paste. Save never overwrites it (spec 9.1).
#[derive(Default)]
struct SourceFile(Mutex<Option<PathBuf>>);

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct OpenedImage {
    /// Every `render` names the image it is for, so a late one can't draw the wrong image.
    pub id: u32,
    pub file_name: String,
    pub width: u32,
    pub height: u32,
    /// What Trim keeps of each frame, before Orientation. The webview does its geometry with these, so it
    /// never waits for a render to know the content's size. One entry per frame.
    pub trim_boxes: Vec<PixelRect>,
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
    toolbox: Arc<Toolbox>,
    name: String,
    extension: Option<String>,
    read: impl FnOnce(&str) -> Result<Vec<u8>, String> + Send + 'static,
) -> Result<OpenedImage, String> {
    let shown_name = name.clone();
    let rx = worker.request_kept(move |pipeline| {
        let mut imported = import::decode(&name, extension.as_deref(), &read(&name)?)?;
        let (width, height) = (imported.frames[0].width, imported.frames[0].height);
        let trim_boxes: Vec<PixelRect> = imported.frames.iter().map(pipeline::trim_box).collect();
        let content = trim_boxes[0];
        let id = pipeline.load(Source { frames: imported.frames });
        // Enhance is tried out here, so that a Suggestion never holds one that fails. The Sticker comes last: it
        // is shown first, and the pipeline keeps the result.
        let mut suggest = |output| {
            let suggest = |can_enhance| suggestion::suggest(content.width, content.height, output, can_enhance);
            let recipe = suggest(toolbox.can_enhance());
            match pipeline.trim_box_after_tools(&recipe) {
                Err(e) if recipe.enhance.on => {
                    if !imported.notes.contains(&e) {
                        imported.notes.push(e);
                    }
                    suggest(false)
                }
                _ => recipe,
            }
        };
        let pack_icon = suggest(Output::PackIcon);
        let suggestions = Suggestions { sticker: suggest(Output::Sticker), pack_icon };
        Ok(OpenedImage { id, file_name: name, width, height, trim_boxes, suggestions, notes: imported.notes })
    });
    worker::answer(rx).await.map_err(|e| if e == worker::PANICKED { format!("Can't open {shown_name}: the file is damaged.") } else { e })
}

#[tauri::command]
async fn open_file(worker: State<'_, Worker>, toolbox: State<'_, Arc<Toolbox>>, source: State<'_, SourceFile>, path: String) -> Result<OpenedImage, String> {
    let file = Path::new(&path);
    let name = file.file_name().map_or_else(|| path.clone(), |n| n.to_string_lossy().into_owned());
    let extension = file.extension().map(|e| e.to_string_lossy().into_owned());
    let from = PathBuf::from(&path);
    let opened = open(&worker, toolbox.inner().clone(), name, extension, move |name| import::read_file(Path::new(&path), name)).await?;
    *source.0.lock().unwrap() = Some(from);
    Ok(opened)
}

/// What a paste would open. Separate from opening it, so 'Discard changes?' is only asked when there is an image.
#[tauri::command]
async fn clipboard_contents() -> Result<ClipboardContents, String> {
    clipboard::contents()
}

#[tauri::command]
async fn open_clipboard_image(worker: State<'_, Worker>, toolbox: State<'_, Arc<Toolbox>>, source: State<'_, SourceFile>) -> Result<OpenedImage, String> {
    let opened = open(&worker, toolbox.inner().clone(), PASTED_NAME.into(), None, |_| clipboard::image_bytes()).await?;
    *source.0.lock().unwrap() = None;
    Ok(opened)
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

/// Runs Enhance and Remove background for a Recipe that is about to be committed. Gives what Trim keeps of the
/// result, in its pixels; a tool that fails, or finds no subject, is the error.
#[tauri::command]
async fn run_tools(worker: State<'_, Worker>, image_id: u32, recipe: Recipe) -> Result<PixelRect, String> {
    let rx = worker.request_kept(move |pipeline| {
        if pipeline.image_id() != image_id {
            return Err(worker::SUPERSEDED.into());
        }
        pipeline.trim_box_after_tools(&recipe)
    });
    worker::answer(rx).await
}

/// One of the Save dialog's two files. The pixels come from the worker; the encoding runs beside it, so that
/// both formats are made at the same time.
#[tauri::command]
async fn encode_file(worker: State<'_, Worker>, files: State<'_, Files>, image_id: u32, recipe: Recipe, format: Format) -> Result<EncodedFile, String> {
    let wanted = Wanted { image_id, recipe: recipe.clone() };
    if let Some(ready) = files.ready_or_start_afresh(&wanted, format) {
        return Ok(ready);
    }
    let cap = encode::cap(recipe.output);
    let rx = worker.request_kept(move |pipeline| {
        if pipeline.image_id() != image_id {
            return Err("Another image has been opened.".into());
        }
        Ok(pipeline::compose(&pipeline.render(&recipe)?, recipe.canvas, recipe.placement))
    });
    let composed = worker::answer(rx).await?;
    let encoded = tauri::async_runtime::spawn_blocking(move || encode::encode(&composed, format, cap)).await.map_err(|e| e.to_string())??;
    Ok(files.keep(&wanted, format, encoded, cap))
}

#[tauri::command]
fn save_folder(app: AppHandle, source: State<'_, SourceFile>) -> Result<String, String> {
    settings::save_folder(&app, source.0.lock().unwrap().as_deref()).map(|folder| folder.to_string_lossy().into_owned())
}

/// What to save, and where. `name` has no extension: it follows the format, so the two always match.
#[derive(Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SaveRequest {
    image_id: u32,
    recipe: Recipe,
    format: Format,
    folder: String,
    name: String,
    /// The user has agreed to replace a file of that name.
    replace: bool,
}

#[tauri::command]
async fn save_file(app: AppHandle, files: State<'_, Files>, source: State<'_, SourceFile>, request: SaveRequest) -> Result<SaveResult, String> {
    let SaveRequest { image_id, recipe, format, folder, name, replace } = request;
    let bytes = files.bytes(&Wanted { image_id, recipe }, format)?;
    let source = source.0.lock().unwrap().clone();
    let file_name = format!("{name}.{}", format.extension());
    let into = PathBuf::from(&folder);
    let result = tauri::async_runtime::spawn_blocking(move || save::write(&into, &file_name, &bytes, source.as_deref(), replace))
        .await
        .map_err(|e| e.to_string())??;
    if result == SaveResult::Saved
        && let Err(e) = settings::set_save_folder(&app, &folder)
    {
        // The file is saved, which is what counts.
        eprintln!("could not save the last folder: {e}");
    }
    Ok(result)
}

#[tauri::command]
fn settings(app: AppHandle) -> Settings {
    settings::load(&app)
}

/// Which of the Mac tools work here.
#[tauri::command]
async fn tools(toolbox: State<'_, Arc<Toolbox>>) -> Result<Tools, String> {
    let toolbox = toolbox.inner().clone();
    tauri::async_runtime::spawn_blocking(move || toolbox.tools()).await.map_err(|e| e.to_string())
}

/// Answers once the model is there. `progress` gets 0 to 1.
#[tauri::command]
async fn download_enhance_model(app: AppHandle, toolbox: State<'_, Arc<Toolbox>>, progress: Channel<f64>) -> Result<(), String> {
    tools::download_model(&app, |share| {
        let _ = progress.send(share);
    })
    .await?;
    toolbox.set_downloaded();
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let toolbox = Arc::new(Toolbox::new(Helper::sidecar(app.handle().clone())));
            app.manage(Worker::spawn(Pipeline::new(Arc::clone(&toolbox))));
            app.manage(toolbox);
            menu::install(app.handle())?;
            #[cfg(target_os = "macos")]
            scroll::forward(app.handle().clone());
            Ok(())
        })
        .on_menu_event(|app, event| menu::on_event(app, &event))
        .manage(Files::default())
        .manage(SourceFile::default())
        .invoke_handler(tauri::generate_handler![open_file, clipboard_contents, open_clipboard_image, render, encode_file, save_folder, save_file, settings, tools, run_tools, download_enhance_model])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::import::tests::{webp, webp_that_panics};

    #[test]
    fn a_decoder_panic_is_an_import_error_and_keeps_the_open_image() {
        let worker = Worker::spawn(Pipeline::default());
        let toolbox = Arc::new(Toolbox::new(Helper::none()));
        let import = |name: &str, bytes: Vec<u8>| tauri::async_runtime::block_on(open(&worker, Arc::clone(&toolbox), name.into(), None, move |_| Ok(bytes)));
        let first = import("good.webp", webp(2)).unwrap();
        assert_eq!(import("bad.webp", webp_that_panics()).err().unwrap(), "Can't open bad.webp: the file is damaged.");
        let still_open = worker.request_kept(|p| Ok(p.image_id())).recv().unwrap();
        assert_eq!(still_open, Ok(first.id));
    }
}
