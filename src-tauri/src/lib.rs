mod pipeline;
mod recipe;
mod worker;

use serde::Serialize;
use tauri::ipc::Response;
use tauri::State;
use ts_rs::TS;

use pipeline::{Image, Source};
use recipe::{Placement, Recipe};
use worker::Worker;

/// Skeleton only (TKT-17): the image opened at startup until Import (TKT-23) exists.
/// A local test-set file (gitignored), so it exists only on the user's Mac.
const DEV_IMAGE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../.scratch/sticker-editor/test-set/derived/transparent-edges.png");

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct OpenedImage {
    pub file_name: String,
    pub width: u32,
    pub height: u32,
    pub frame_count: u32,
    /// What to show first. Import will return the Suggestion here.
    pub recipe: Recipe,
}

#[tauri::command]
async fn open_dev_image(worker: State<'_, Worker>) -> Result<OpenedImage, String> {
    worker
        .run(|pipeline| {
            let decoded = image::open(DEV_IMAGE).map_err(|e| format!("Can't open the test image: {e}"))?.to_rgba8();
            let (width, height) = decoded.dimensions();
            pipeline.load(Source { frames: vec![Image::new(width, height, decoded.into_raw())] });
            let file_name = std::path::Path::new(DEV_IMAGE).file_name().unwrap().to_string_lossy().into_owned();
            // Stand-in for the Suggestion until Import (TKT-23): largest Scale up to 100% that fits 512, centred.
            let mut recipe = Recipe::untouched();
            let scale = (51200.0 / width.max(height) as f64).min(100.0);
            let (w, h) = pipeline::drawn_size(width, height, scale);
            recipe.placement = Placement { scale_percent: scale, x: (512 - w as i32) / 2, y: (512 - h as i32) / 2 };
            Ok(OpenedImage { file_name, width, height, frame_count: 1, recipe })
        })
        .await
}

/// The content at its drawn size as raw RGBA over the binary IPC channel (spec 13.4):
/// 4 bytes width, 4 bytes height (little-endian u32), then width × height × 4 bytes of straight RGBA.
#[tauri::command]
async fn render(worker: State<'_, Worker>, recipe: Recipe) -> Result<Response, String> {
    let img = worker.run(move |pipeline| pipeline.render(&recipe)).await?;
    let mut bytes = Vec::with_capacity(8 + img.rgba.len());
    bytes.extend_from_slice(&img.width.to_le_bytes());
    bytes.extend_from_slice(&img.height.to_le_bytes());
    bytes.extend_from_slice(&img.rgba);
    Ok(Response::new(bytes))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(Worker::spawn())
        .invoke_handler(tauri::generate_handler![open_dev_image, render])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
