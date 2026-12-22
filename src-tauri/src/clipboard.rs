//! What Cmd+V finds on the clipboard, in the order of spec 4.1: files, then image data, then text.

use clipboard_rs::{common::RustImage, Clipboard, ClipboardContext, ContentFormat};
use serde::Serialize;
use ts_rs::TS;

#[derive(Debug, PartialEq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum ClipboardContents {
    /// Copied files. The first is opened; Finder's icon image that comes along is ignored.
    Files { paths: Vec<String> },
    Image,
    Text,
    Nothing,
}

/// The clipboard's own image bytes, best first. Read raw so an embedded colour profile survives
/// (macOS screenshots carry the display's), which clipboard-rs's `get_image` would drop.
#[cfg(target_os = "macos")]
const RAW_FORMATS: &[&str] = &["public.png", "public.tiff"];
#[cfg(target_os = "windows")]
const RAW_FORMATS: &[&str] = &["PNG"];
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const RAW_FORMATS: &[&str] = &["image/png"];

pub fn contents() -> Result<ClipboardContents, String> {
    let clipboard = context()?;
    let paths: Vec<String> = clipboard.get_files().unwrap_or_default().iter().map(|f| local_path(f)).collect();
    Ok(if !paths.is_empty() {
        ClipboardContents::Files { paths }
    } else if clipboard.has(ContentFormat::Image) {
        ClipboardContents::Image
    } else if clipboard.has(ContentFormat::Text) {
        ClipboardContents::Text
    } else {
        ClipboardContents::Nothing
    })
}

pub fn image_bytes() -> Result<Vec<u8>, String> {
    let clipboard = context()?;
    for format in RAW_FORMATS {
        if let Ok(bytes) = clipboard.get_buffer(format)
            && !bytes.is_empty() {
                return Ok(bytes);
            }
    }
    let png = clipboard.get_image().and_then(|img| img.to_png()).map_err(|e| format!("Can't read the clipboard image: {e}"))?;
    Ok(png.get_bytes().to_vec())
}

fn context() -> Result<ClipboardContext, String> {
    ClipboardContext::new().map_err(|e| format!("Can't read the clipboard: {e}"))
}

/// Linux hands files over as percent-encoded `file://` URIs; macOS and Windows as plain paths.
fn local_path(file: &str) -> String {
    tauri::Url::parse(file)
        .ok()
        .filter(|url| url.scheme() == "file")
        .and_then(|url| url.to_file_path().ok())
        .map_or_else(|| file.to_string(), |path| path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_uris_become_paths() {
        assert_eq!(local_path("file:///home/me/my%20meme%20%C3%A9.png"), "/home/me/my meme é.png");
        assert_eq!(local_path("/Users/me/50% off.png"), "/Users/me/50% off.png");
    }
}
