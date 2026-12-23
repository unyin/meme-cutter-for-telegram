//! The Recipe: every edit for the current image (GLOSSARY.md, spec 13.1).
//! The webview holds it; Rust turns it into pixels. The TypeScript type is generated from here
//! with ts-rs into `src/bindings/` (`bun run bindings`), so never edit the generated files.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Recipe {
    pub output: Output,
    /// Frame of an animated Source Image, 0-based (spec 4.4). Always 0 for a still image.
    pub frame: u32,
    pub orientation: Orientation,
    /// In Source Image pixels after Orientation; turned and flipped with the image (spec 6.4, 6.6).
    pub crop: Option<PixelRect>,
    pub enhance: Enhance,
    /// `None` while Remove background is off (spec 6.7).
    pub remove_background: Option<RemoveBackground>,
    pub trim: bool,
    pub canvas: CanvasSize,
    pub placement: Placement,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Output {
    /// Longest side exactly 512 px (spec 2).
    Sticker,
    /// Exactly 100×100 px (spec 2).
    PackIcon,
}

/// One of the eight EXIF-style states: 0–3 clockwise quarter turns, then an optional horizontal mirror.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Orientation {
    pub quarter_turns: u8,
    pub mirrored: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PixelRect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

/// Enhance is a toggle; the factor is remembered while it is off (spec 6.8).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Enhance {
    pub on: bool,
    pub factor: EnhanceFactor,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum EnhanceFactor {
    /// The smallest factor that reaches the target; kept until the user clicks a factor.
    Suggested,
    X2,
    X4,
    X8,
    X16,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RemoveBackground {
    /// Whether lines of text are kept too. While this step is on, the Keep text checkbox shows and changes this
    /// value (spec 6.7).
    pub keep_text: bool,
    /// Edge slider, 0–3 px.
    pub edge: u8,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CanvasSize {
    pub width: u32,
    pub height: u32,
}

/// Where the content sits on the Canvas (GLOSSARY.md: Placement).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Placement {
    /// 1–100, stored exactly (spec 6.2).
    pub scale_percent: f64,
    /// Top-left of the drawn content in whole Canvas pixels; may be negative (content past the edge).
    pub x: i32,
    pub y: i32,
}

impl Recipe {
    /// No edits: the Source Image on a 512×512 Sticker Canvas at 100%, top-left. The Suggestion builds on it.
    pub fn untouched() -> Self {
        Recipe {
            output: Output::Sticker,
            frame: 0,
            orientation: Orientation::default(),
            crop: None,
            enhance: Enhance { on: false, factor: EnhanceFactor::Suggested },
            remove_background: None,
            trim: false,
            canvas: CanvasSize { width: 512, height: 512 },
            placement: Placement { scale_percent: 100.0, x: 0, y: 0 },
        }
    }
}
