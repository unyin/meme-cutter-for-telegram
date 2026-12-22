//! The pixel pipeline with a cache per stage (spec 13.2).
//!
//! decode → EXIF → sRGB happen once on load (`Source`). After that each stage keeps its result with the
//! Recipe values it ran with; a render re-runs only from the first stage whose values changed.
//! Stages that later milestones build are pass-throughs for now (marked with their ticket).

use std::sync::Arc;

use fast_image_resize::{images::Image as FrImage, images::ImageRef, FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer};

use crate::recipe::{Enhance, Orientation, PixelRect, Recipe, RemoveBackground};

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
        Stage::Orientation => Ok(input()),      // TKT-29
        Stage::Crop => Ok(input()),             // TKT-29
        Stage::Enhance => Ok(input()),          // TKT-41
        Stage::RemoveBackground => Ok(input()), // TKT-41
        // Crop overrides Trim (spec 6.4).
        Stage::Trim if recipe.trim && recipe.crop.is_none() => Ok(trim(&input())),
        Stage::Trim => Ok(input()),
        Stage::Resize => resize_to_scale(&input(), recipe.placement.scale_percent),
    }
}

/// Cuts fully transparent rows and columns off the edges (spec 6.5). A fully transparent image stays as it is.
pub fn trim(img: &Image) -> Image {
    let (w, h) = (img.width as usize, img.height as usize);
    let visible = |x: usize, y: usize| img.rgba[(y * w + x) * 4 + 3] != 0;
    let row = |y: &usize| (0..w).any(|x| visible(x, *y));
    let (Some(top), Some(bottom)) = ((0..h).find(row), (0..h).rfind(row)) else { return img.clone() };
    let column = |x: &usize| (top..=bottom).any(|y| visible(*x, y));
    let (Some(left), Some(right)) = ((0..w).find(column), (0..w).rfind(column)) else { return img.clone() };
    if (left, top, right + 1, bottom + 1) == (0, 0, w, h) {
        return img.clone();
    }
    let rgba = (top..=bottom).flat_map(|y| &img.rgba[(y * w + left) * 4..(y * w + right + 1) * 4]).copied().collect();
    Image::new((right - left + 1) as u32, (bottom - top + 1) as u32, rgba)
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
