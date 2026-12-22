//! The pixel pipeline with a cache per stage (spec 13.2).
//!
//! decode → EXIF → sRGB happen once on load (`Source`). After that each stage keeps its result with the
//! Recipe values it ran with; a render re-runs only from the first stage whose values changed.
//! Stages that later milestones build are pass-throughs for now (marked with their ticket).

use std::sync::Arc;

use fast_image_resize::{images::Image as FrImage, images::ImageRef, FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer};
use image::{imageops, ImageBuffer, Rgba, RgbaImage};

use crate::recipe::{CanvasSize, Enhance, Orientation, PixelRect, Placement, Recipe, RemoveBackground};

/// Straight (not premultiplied) RGBA8 in sRGB. Cheap to clone: the pixels are shared.
#[derive(Clone, Debug, PartialEq)]
pub struct Image {
    pub width: u32,
    pub height: u32,
    pub rgba: Arc<Vec<u8>>,
}

impl Image {
    pub fn new(width: u32, height: u32, rgba: Vec<u8>) -> Self {
        assert_eq!(rgba.len(), width as usize * height as usize * 4, "RGBA length does not match {width}×{height}");
        Image { width, height, rgba: Arc::new(rgba) }
    }

    /// The same pixels as the `image` crate sees them, not copied.
    fn view(&self) -> ImageBuffer<Rgba<u8>, &[u8]> {
        ImageBuffer::from_raw(self.width, self.height, self.rgba.as_slice()).expect("the length is checked in `new`")
    }
}

impl From<RgbaImage> for Image {
    fn from(img: RgbaImage) -> Self {
        let (w, h) = img.dimensions();
        Image::new(w, h, img.into_raw())
    }
}

/// The decoded Source Image: every frame, EXIF applied, in sRGB. Built once per import.
pub struct Source {
    pub frames: Vec<Image>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stage {
    Frame,
    Orientation,
    Crop,
    Enhance,
    RemoveBackground,
    Trim,
    Resize,
}

const STAGES: [Stage; 7] =
    [Stage::Frame, Stage::Orientation, Stage::Crop, Stage::Enhance, Stage::RemoveBackground, Stage::Trim, Stage::Resize];

/// The Recipe values one stage depends on. Equal keys mean the cached result is still good.
#[derive(Clone, Debug, PartialEq)]
enum Key {
    Frame(u32),
    Orientation(Orientation),
    Crop(Option<PixelRect>),
    Enhance(Enhance),
    RemoveBackground(Option<RemoveBackground>),
    Trim(bool),
    /// Scale as raw bits, so the cache compares exactly what the Recipe stores.
    Resize(u64),
}

fn key(stage: Stage, r: &Recipe) -> Key {
    match stage {
        Stage::Frame => Key::Frame(r.frame),
        Stage::Orientation => Key::Orientation(r.orientation),
        Stage::Crop => Key::Crop(r.crop),
        Stage::Enhance => Key::Enhance(r.enhance),
        Stage::RemoveBackground => Key::RemoveBackground(r.remove_background),
        Stage::Trim => Key::Trim(r.trim),
        Stage::Resize => Key::Resize(r.placement.scale_percent.to_bits()),
    }
}

#[derive(Default)]
pub struct Pipeline {
    source: Option<Source>,
    /// Counts imports, so a render asked for with the previous image's Recipe can be told apart.
    image_id: u32,
    /// `cache[i]` is the result of `STAGES[i]`, with the key it ran with.
    cache: Vec<(Key, Image)>,
    /// Stages the last render actually ran (for tests and timing logs).
    last_ran: Vec<Stage>,
}

impl Pipeline {
    /// Returns the new image's id.
    pub fn load(&mut self, source: Source) -> u32 {
        self.source = Some(source);
        self.cache.clear();
        self.image_id += 1;
        self.image_id
    }

    pub fn image_id(&self) -> u32 {
        self.image_id
    }

    #[cfg_attr(not(test), allow(dead_code))]
    pub fn last_ran(&self) -> &[Stage] {
        &self.last_ran
    }

    /// The content at its drawn size, ready to place on the Canvas.
    pub fn render(&mut self, recipe: &Recipe) -> Result<Image, String> {
        let source = self.source.as_ref().ok_or("No image is open")?;
        self.last_ran.clear();
        let mut current: Option<Image> = None;
        for (i, &stage) in STAGES.iter().enumerate() {
            let k = key(stage, recipe);
            if let Some((cached_key, img)) = self.cache.get(i) {
                if *cached_key == k {
                    current = Some(img.clone());
                    continue;
                }
                self.cache.truncate(i);
            }
            let out = run(stage, recipe, source, current.as_ref())?;
            self.last_ran.push(stage);
            self.cache.push((k, out.clone()));
            current = Some(out);
        }
        Ok(current.expect("the pipeline has stages"))
    }
}

fn run(stage: Stage, recipe: &Recipe, source: &Source, input: Option<&Image>) -> Result<Image, String> {
    let input = || input.expect("only the Frame stage has no input").clone();
    match stage {
        Stage::Frame => source.frames.get(recipe.frame as usize).cloned().ok_or_else(|| format!("No frame {}", recipe.frame + 1)),
        Stage::Orientation => Ok(orient(&input(), recipe.orientation)),
        Stage::Crop => recipe.crop.map_or_else(|| Ok(input()), |rect| cut(&input(), rect)),
        Stage::Enhance => Ok(input()),          // TKT-41
        Stage::RemoveBackground => Ok(input()), // TKT-41
        // Crop overrides Trim (spec 6.4).
        Stage::Trim if recipe.trim && recipe.crop.is_none() => Ok(trim(&input())),
        Stage::Trim => Ok(input()),
        Stage::Resize => resize_to_scale(&input(), recipe.placement.scale_percent),
    }
}

/// Clockwise quarter turns, then the mirror (see `Orientation`).
fn orient(img: &Image, o: Orientation) -> Image {
    let turned: Image = match o.quarter_turns % 4 {
        0 => img.clone(),
        1 => imageops::rotate90(&img.view()).into(),
        2 => imageops::rotate180(&img.view()).into(),
        _ => imageops::rotate270(&img.view()).into(),
    };
    if o.mirrored { imageops::flip_horizontal(&turned.view()).into() } else { turned }
}

/// The part of `img` inside `rect`.
fn cut(img: &Image, rect: PixelRect) -> Result<Image, String> {
    let PixelRect { x, y, width, height } = rect;
    if width == 0 || height == 0 || x.saturating_add(width) > img.width || y.saturating_add(height) > img.height {
        return Err(format!("The crop {width}×{height} at {x}, {y} is outside the image ({}×{} px)", img.width, img.height));
    }
    if (width, height) == (img.width, img.height) {
        return Ok(img.clone());
    }
    let mut rgba = Vec::with_capacity(width as usize * height as usize * 4);
    for row in y..y + height {
        let start = (row * img.width + x) as usize * 4;
        rgba.extend_from_slice(&img.rgba[start..start + width as usize * 4]);
    }
    Ok(Image::new(width, height, rgba))
}

/// Cuts fully transparent rows and columns off the edges (spec 6.5).
pub fn trim(img: &Image) -> Image {
    cut(img, trim_box(img)).expect("the trim box lies inside the image")
}

/// What Trim keeps. A fully transparent image keeps everything.
pub fn trim_box(img: &Image) -> PixelRect {
    let (w, h) = (img.width as usize, img.height as usize);
    let visible = |x: usize, y: usize| img.rgba[(y * w + x) * 4 + 3] != 0;
    let row = |y: &usize| (0..w).any(|x| visible(x, *y));
    let whole = PixelRect { x: 0, y: 0, width: img.width, height: img.height };
    let (Some(top), Some(bottom)) = ((0..h).find(row), (0..h).rfind(row)) else { return whole };
    let column = |x: &usize| (top..=bottom).any(|y| visible(*x, y));
    let (Some(left), Some(right)) = ((0..w).find(column), (0..w).rfind(column)) else { return whole };
    PixelRect { x: left as u32, y: top as u32, width: (right - left + 1) as u32, height: (bottom - top + 1) as u32 }
}

/// The Canvas as it is exported: the rendered content at its Placement, cut at the Canvas edges (spec 13.3).
/// The webview places the same bitmap at the same offset, so its preview at 100% view zoom shows these pixels.
#[cfg_attr(not(test), allow(dead_code))] // Save (TKT-36) encodes this.
pub fn compose(content: &Image, canvas: CanvasSize, placement: Placement) -> Image {
    let mut out = RgbaImage::new(canvas.width, canvas.height);
    // `replace` copies pixels unblended, so their exact values survive.
    imageops::replace(&mut out, &content.view(), placement.x.into(), placement.y.into());
    out.into()
}

/// Drawn size for a Scale: whole pixels, at least 1 (spec 6.2).
pub fn drawn_size(width: u32, height: u32, scale_percent: f64) -> (u32, u32) {
    let side = |s: u32| ((s as f64 * scale_percent / 100.0).round() as u32).max(1);
    (side(width), side(height))
}

/// The only resizer in the app: Lanczos3, alpha-aware (spec 13.3).
fn resize_to_scale(img: &Image, scale_percent: f64) -> Result<Image, String> {
    let (w, h) = drawn_size(img.width, img.height, scale_percent);
    if (w, h) == (img.width, img.height) {
        return Ok(img.clone());
    }
    let src = ImageRef::new(img.width, img.height, &img.rgba, PixelType::U8x4).map_err(|e| e.to_string())?;
    let mut dst = FrImage::new(w, h, PixelType::U8x4);
    let options = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(FilterType::Lanczos3)).use_alpha(true);
    Resizer::new().resize(&src, &mut dst, &options).map_err(|e| e.to_string())?;
    Ok(Image::new(w, h, dst.into_vec()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn solid(w: u32, h: u32) -> Image {
        Image::new(w, h, vec![200; (w * h * 4) as usize])
    }

    fn pipeline() -> Pipeline {
        let mut p = Pipeline::default();
        p.load(Source { frames: vec![solid(40, 20), solid(40, 20)] });
        p
    }

    #[test]
    fn first_render_runs_every_stage() {
        let mut p = pipeline();
        p.render(&Recipe::untouched()).unwrap();
        assert_eq!(p.last_ran(), &STAGES);
    }

    #[test]
    fn same_recipe_runs_nothing() {
        let mut p = pipeline();
        let r = Recipe::untouched();
        p.render(&r).unwrap();
        p.render(&r).unwrap();
        assert!(p.last_ran().is_empty());
    }

    #[test]
    fn change_reruns_from_first_touched_stage() {
        let mut p = pipeline();
        let mut r = Recipe::untouched();
        p.render(&r).unwrap();
        r.trim = true;
        p.render(&r).unwrap();
        assert_eq!(p.last_ran(), &[Stage::Trim, Stage::Resize]);
        r.frame = 1;
        p.render(&r).unwrap();
        assert_eq!(p.last_ran(), &STAGES);
    }

    #[test]
    fn moving_the_content_needs_no_render_work() {
        let mut p = pipeline();
        let mut r = Recipe::untouched();
        p.render(&r).unwrap();
        r.placement.x = 30;
        r.placement.y = -5;
        p.render(&r).unwrap();
        assert!(p.last_ran().is_empty());
    }

    #[test]
    fn resize_gives_whole_pixel_drawn_size() {
        let mut p = pipeline();
        let mut r = Recipe::untouched();
        r.placement.scale_percent = 50.0;
        let img = p.render(&r).unwrap();
        assert_eq!((img.width, img.height), (20, 10));
        assert_eq!(img.rgba.len(), 20 * 10 * 4);
        assert_eq!(drawn_size(40, 20, 10.0), (4, 2));
        assert_eq!(drawn_size(3, 3, 10.0), (1, 1));
    }

    #[test]
    fn trim_cuts_only_transparent_edges() {
        // 6×5, transparent but for (1,2) and (4,3); the see-through pixels between them stay.
        let mut rgba = vec![0; 6 * 5 * 4];
        rgba[(2 * 6 + 1) * 4..][..4].copy_from_slice(&[10, 20, 30, 1]);
        rgba[(3 * 6 + 4) * 4..][..4].copy_from_slice(&[40, 50, 60, 255]);
        let t = trim(&Image::new(6, 5, rgba));
        assert_eq!((t.width, t.height), (4, 2));
        assert_eq!(t.rgba[..4], [10, 20, 30, 1]);
        assert_eq!(t.rgba[(4 + 3) * 4..], [40, 50, 60, 255]);

        let opaque = solid(4, 3);
        assert!(Arc::ptr_eq(&trim(&opaque).rgba, &opaque.rgba));
        let clear = Image::new(3, 3, vec![0; 36]);
        assert_eq!(trim(&clear), clear);
    }

    /// 3×2 with a different red value in every pixel, so any reordering shows.
    fn numbered() -> Image {
        Image::new(3, 2, (0..6).flat_map(|i| [i, 0, 0, 255]).collect())
    }

    fn reds(img: &Image) -> Vec<u8> {
        img.rgba.iter().step_by(4).copied().collect()
    }

    #[test]
    fn orientation_turns_clockwise_then_mirrors() {
        let turned = |quarter_turns, mirrored| {
            let img = orient(&numbered(), Orientation { quarter_turns, mirrored });
            (img.width, img.height, reds(&img))
        };
        // 0 1 2
        // 3 4 5
        assert_eq!(turned(0, false), (3, 2, vec![0, 1, 2, 3, 4, 5]));
        assert_eq!(turned(1, false), (2, 3, vec![3, 0, 4, 1, 5, 2]));
        assert_eq!(turned(2, false), (3, 2, vec![5, 4, 3, 2, 1, 0]));
        assert_eq!(turned(3, false), (2, 3, vec![2, 5, 1, 4, 0, 3]));
        assert_eq!(turned(0, true), (3, 2, vec![2, 1, 0, 5, 4, 3]));
        assert_eq!(turned(1, true), (2, 3, vec![0, 3, 1, 4, 2, 5]));
    }

    #[test]
    fn crop_runs_after_orientation_and_overrides_trim() {
        let mut p = Pipeline::default();
        p.load(Source { frames: vec![numbered()] });
        let mut r = Recipe::untouched();
        r.trim = true;
        r.orientation.quarter_turns = 1;
        r.crop = Some(PixelRect { x: 1, y: 1, width: 1, height: 2 });
        assert_eq!(reds(&p.render(&r).unwrap()), vec![1, 2]);
        r.crop = Some(PixelRect { x: 1, y: 1, width: 2, height: 2 });
        assert!(p.render(&r).unwrap_err().contains("outside the image"));
    }

    #[test]
    fn compose_places_and_cuts_at_the_canvas_edges() {
        let canvas = CanvasSize { width: 3, height: 3 };
        let at = |x, y| reds(&compose(&numbered(), canvas, Placement { scale_percent: 100.0, x, y }));
        assert_eq!(at(0, 1), vec![0, 0, 0, 0, 1, 2, 3, 4, 5]);
        assert_eq!(at(-1, -1), vec![4, 5, 0, 0, 0, 0, 0, 0, 0]);
        assert_eq!(at(50, 0), vec![0; 9]);
    }

    /// `src/editor/artwork.test.ts` draws the same content with Konva and compares it with this file, so
    /// "preview equals export" (spec 13.3) is checked from both ends. To write it again after a change:
    /// `WRITE_FIXTURE=1 cargo test compose_matches`.
    #[test]
    fn compose_matches_the_fixture_the_webview_is_tested_with() {
        // Clear, half see-through and solid columns, a different colour in every pixel, hanging off two edges.
        let alpha = |x: u32| [0, 128, 255][(x / 4).min(2) as usize];
        let rgba = (0..16 * 24).flat_map(|i| [(i % 24 * 10) as u8, (i / 24 * 15) as u8, (i * 7 % 256) as u8, alpha(i % 24)]).collect();
        let composed = compose(
            &Image::new(24, 16, rgba),
            CanvasSize { width: 20, height: 20 },
            Placement { scale_percent: 100.0, x: -2, y: 8 },
        );
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../src/editor/composed.fixture.rgba");
        if std::env::var_os("WRITE_FIXTURE").is_some() {
            std::fs::write(path, composed.rgba.as_slice()).unwrap();
        }
        assert_eq!(std::fs::read(path).unwrap(), *composed.rgba);
    }

    #[test]
    fn missing_frame_is_an_error() {
        let mut p = pipeline();
        let mut r = Recipe::untouched();
        r.frame = 5;
        assert_eq!(p.render(&r).unwrap_err(), "No frame 6");
    }

    #[test]
    fn new_image_clears_the_cache() {
        let mut p = pipeline();
        let r = Recipe::untouched();
        p.render(&r).unwrap();
        p.load(Source { frames: vec![solid(10, 10)] });
        let img = p.render(&r).unwrap();
        assert_eq!(p.last_ran(), &STAGES);
        assert_eq!(img.width, 10);
    }
}
