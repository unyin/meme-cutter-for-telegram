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
use std::sync::{mpsc, Arc, Mutex};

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
use tools::{Helper, ToolAtWork, Toolbox, Tools, ToolsAnswer};
use worker::Worker;

/// Shown as the file name of a pasted image, and its default save name (spec 4.1).
const PASTED_NAME: &str = "Pasted image";

/// The file the open image came from; `None` for a paste. Save never overwrites it (spec 9.1).
#[derive(Default)]
struct SourceFile(Mutex<Option<PathBuf>>);

/// The file last saved, for `show_saved_file`. Kept here, so the webview can't have just any path shown.
#[derive(Default)]
struct SavedFile(Mutex<Option<PathBuf>>);

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct OpenedImage {
    /// Every `render` names the image it is for, so a late one can't draw the wrong image.
    pub id: u32,
    pub file_name: String,
    pub width: u32,
    pub height: u32,
    /// What Trim keeps of each frame, before Orientation. The webview does its geometry with these, so it never
    /// waits for a render to know the content's size; only a tool makes it wait (`run_tools`). One entry per frame.
    pub trim_boxes: Vec<PixelRect>,
    pub suggestions: Suggestions,
    /// Neutral notes for the notice strip.
    pub notes: Vec<String>,
    /// A Suggestion should have had Enhance, but it failed: an error for the notice strip (spec 7).
    pub enhance_failed: bool,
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
    // A tool still at work on the open image would hold the worker, and with it this import.
    toolbox.stop();
    let rx = worker.request_kept(move |pipeline| {
        toolbox.resume();
        let imported = import::decode(&name, extension.as_deref(), &read(&name)?)?;
        let (width, height) = (imported.frames[0].width, imported.frames[0].height);
        let trim_boxes: Vec<PixelRect> = imported.frames.iter().map(pipeline::trim_box).collect();
        let content = trim_boxes[0];
        let mut next = pipeline.for_next(Source { frames: imported.frames });
        // Enhance is tried out here, so that a Suggestion never holds one that fails. The Sticker comes last: it
        // is shown first, and the pipeline keeps the result.
        let mut enhance_failed = false;
        let mut suggestion_for = |output| {
            let with_enhance = |can_enhance| suggestion::suggest(content.width, content.height, output, can_enhance);
            let recipe = with_enhance(toolbox.can_enhance());
            if !matches!(next.run_tools(&recipe, |_| {}), Ok(ToolsAnswer::EnhanceFailed)) {
                return recipe;
            }
            enhance_failed = true;
            with_enhance(false)
        };
        let pack_icon = suggestion_for(Output::PackIcon);
        let suggestions = Suggestions { sticker: suggestion_for(Output::Sticker), pack_icon };
        let id = next.image_id();
        *pipeline = next;
        Ok(OpenedImage { id, file_name: name, width, height, trim_boxes, suggestions, notes: imported.notes, enhance_failed })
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

/// Runs Enhance and Remove background for a Recipe that is about to be committed. `at_work` hears of each tool as it
/// starts.
#[tauri::command]
async fn run_tools(worker: State<'_, Worker>, image_id: u32, recipe: Recipe, at_work: Channel<ToolAtWork>) -> Result<ToolsAnswer, String> {
    worker::answer(request_tools(&worker, image_id, recipe, at_work)).await
}

/// A run that reaches the worker after another image has been opened answers `SUPERSEDED` and leaves it alone.
fn request_tools(worker: &Worker, image_id: u32, recipe: Recipe, at_work: Channel<ToolAtWork>) -> mpsc::Receiver<Result<ToolsAnswer, String>> {
    worker.request_kept(move |pipeline| {
        if pipeline.image_id() != image_id {
            return Err(worker::SUPERSEDED.into());
        }
        // A webview that has gone away no longer needs to hear it.
        pipeline.run_tools(&recipe, |tool| drop(at_work.send(tool)))
    })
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
async fn save_file(app: AppHandle, files: State<'_, Files>, source: State<'_, SourceFile>, saved: State<'_, SavedFile>, request: SaveRequest) -> Result<SaveResult, String> {
    let SaveRequest { image_id, recipe, format, folder, name, replace } = request;
    let bytes = files.bytes(&Wanted { image_id, recipe }, format)?;
    let source = source.0.lock().unwrap().clone();
    let file_name = format!("{name}.{}", format.extension());
    let into = PathBuf::from(&folder);
    let path = into.join(&file_name);
    let result = tauri::async_runtime::spawn_blocking(move || save::write(&into, &file_name, &bytes, source.as_deref(), replace))
        .await
        .map_err(|e| e.to_string())??;
    if result == SaveResult::Saved {
        *saved.0.lock().unwrap() = Some(path);
        if let Err(e) = settings::set_save_folder(&app, &folder) {
            // The file is saved, which is what counts.
            eprintln!("could not save the last folder: {e}");
        }
    }
    Ok(result)
}

/// Shows the file last saved, selected, in Finder or what the system has for it.
#[tauri::command]
async fn show_saved_file(saved: State<'_, SavedFile>) -> Result<(), String> {
    let path = saved.0.lock().unwrap().clone().filter(|path| path.exists()).ok_or("The saved file is no longer there")?;
    tauri_plugin_opener::reveal_item_in_dir(path).map_err(|e| e.to_string())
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
        .manage(SavedFile::default())
        .invoke_handler(tauri::generate_handler![open_file, clipboard_contents, open_clipboard_image, render, encode_file, save_folder, save_file, show_saved_file, settings, tools, run_tools, download_enhance_model])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;
    use crate::import::tests::{webp, webp_that_panics};
    use crate::recipe::RemoveBackground;

    /// A channel for runs whose tools nobody watches.
    fn unheard() -> Channel<ToolAtWork> {
        Channel::new(|_| Ok(()))
    }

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

    fn import(worker: &Worker, toolbox: &Arc<Toolbox>, bytes: Vec<u8>) -> Result<OpenedImage, String> {
        tauri::async_runtime::block_on(open(worker, Arc::clone(toolbox), "a.png".into(), None, move |_| Ok(bytes)))
    }

    #[test]
    fn an_enhance_that_fails_in_an_import_is_reported_apart_from_the_notes_and_a_panic_keeps_the_open_image() {
        let with = |toolbox: Toolbox| {
            let toolbox = Arc::new(toolbox);
            (Worker::spawn(Pipeline::new(Arc::clone(&toolbox))), toolbox)
        };
        let (worker, toolbox) = with(Toolbox::all_working(Helper::fake(|_| Err("no".into()))));
        let opened = import(&worker, &toolbox, webp(2)).unwrap();
        assert!(opened.enhance_failed && opened.notes.is_empty());
        assert!(!opened.suggestions.sticker.enhance.on && !opened.suggestions.pack_icon.enhance.on);

        // Without Enhance there is nothing to fail.
        let (worker, toolbox) = with(Toolbox::new(Helper::none()));
        assert!(!import(&worker, &toolbox, webp(2)).unwrap().enhance_failed);

        let (worker, toolbox) = with(Toolbox::all_working(Helper::fake(|_| panic!("a helper call that panics, on purpose"))));
        // Large enough that no Suggestion asks for Enhance.
        let first = import(&worker, &toolbox, png(600, 600)).unwrap();
        assert!(import(&worker, &toolbox, webp(2)).is_err());
        assert_eq!(worker.request_kept(|p| Ok(p.image_id())).recv().unwrap(), Ok(first.id));
    }

    fn png(width: u32, height: u32) -> Vec<u8> {
        let img = image::RgbaImage::from_pixel(width, height, image::Rgba([200, 10, 10, 255]));
        let mut bytes = std::io::Cursor::new(Vec::new());
        img.write_to(&mut bytes, image::ImageFormat::Png).unwrap();
        bytes.into_inner()
    }

    #[test]
    fn an_image_opened_while_the_helper_is_busy_with_the_old_one_gets_its_own_results() {
        // A stand-in that enlarges and keeps everything, and holds its first Remove background back until told.
        let (begun, has_begun) = mpsc::channel();
        let (release, held) = mpsc::channel::<()>();
        let held = Mutex::new(Some(held));
        let toolbox = Arc::new(Toolbox::all_working(Helper::fake(move |args| {
            let after = |name| args[args.iter().position(|a| *a == name).unwrap() + 1];
            let mut img = image::open(after("--in")).unwrap().into_rgba8();
            if args[0] == "enhance" {
                let factor: u32 = after("--factor").parse().unwrap();
                img = image::imageops::resize(&img, img.width() * factor, img.height() * factor, image::imageops::FilterType::Nearest);
            } else if let Some(wait) = held.lock().unwrap().take() {
                begun.send(()).unwrap();
                wait.recv_timeout(Duration::from_secs(10)).unwrap();
            }
            img.save(after("--out")).unwrap();
            Ok(br#"{"subjects":1}"#.into())
        })));
        let worker = Worker::spawn(Pipeline::new(Arc::clone(&toolbox)));
        let old = import(&worker, &toolbox, png(600, 600)).unwrap();
        let mut cut_out = old.suggestions.sticker.clone();
        cut_out.remove_background = Some(RemoveBackground { keep_text: false, edge: 0 });
        let old_run = request_tools(&worker, old.id, cut_out.clone(), unheard());
        has_begun.recv_timeout(Duration::from_secs(10)).unwrap();

        let new = std::thread::scope(|scope| {
            // It queues behind the old run.
            let new = scope.spawn(|| import(&worker, &toolbox, png(300, 200)).unwrap());
            std::thread::sleep(Duration::from_millis(50));
            release.send(()).unwrap();
            new.join().unwrap()
        });
        let done = |width, height| ToolsAnswer::Done { trim_box: PixelRect { x: 0, y: 0, width, height }, subject_found: true };
        assert_eq!(old_run.recv().unwrap(), Ok(done(600, 600)));
        // The new image's Suggestion has its Enhance: 300 × 200, twice as large.
        assert!(new.suggestions.sticker.enhance.on && !new.enhance_failed);
        let mut recipe = new.suggestions.sticker.clone();
        recipe.remove_background = cut_out.remove_background;
        assert_eq!(request_tools(&worker, new.id, recipe, unheard()).recv().unwrap(), Ok(done(600, 400)));
        // A run for the old image that comes late is turned away.
        assert_eq!(request_tools(&worker, old.id, cut_out, unheard()).recv().unwrap(), Err(worker::SUPERSEDED.to_string()));
    }

    #[cfg(unix)]
    #[test]
    fn opening_an_image_stops_the_helper_at_work_on_the_old_one() {
        // A stand-in whose first Remove background takes half a minute; the next one copies the image.
        let notes = tempfile::tempdir().unwrap();
        let begun = notes.path().join("begun");
        let script = format!(r#"if mkdir '{}' 2>/dev/null; then exec sleep 30; fi; cp "$3" "$5"; echo '{{"subjects":1}}'"#, begun.display());
        let toolbox = Arc::new(Toolbox::all_working(Helper::process(move || {
            let mut command = std::process::Command::new("/bin/sh");
            command.args(["-c", &script, "stand-in"]);
            Ok(command)
        })));
        let worker = Worker::spawn(Pipeline::new(Arc::clone(&toolbox)));
        // Large enough that no Suggestion asks for Enhance.
        let old = import(&worker, &toolbox, png(600, 600)).unwrap();
        let mut recipe = old.suggestions.sticker.clone();
        recipe.remove_background = Some(RemoveBackground { keep_text: false, edge: 0 });
        let started = std::time::Instant::now();
        let old_run = request_tools(&worker, old.id, recipe.clone(), unheard());
        while !begun.exists() {
            std::thread::sleep(Duration::from_millis(5));
        }
        let new = import(&worker, &toolbox, png(520, 520)).unwrap();
        assert!(old_run.recv().unwrap().is_err());
        let done = ToolsAnswer::Done { trim_box: PixelRect { x: 0, y: 0, width: 520, height: 520 }, subject_found: true };
        assert_eq!(request_tools(&worker, new.id, recipe, unheard()).recv().unwrap(), Ok(done));
        assert!(started.elapsed() < Duration::from_secs(20));
    }
}
