//! The pixel pipeline with a cache per stage (spec 13.2).
//!
//! decode → EXIF → sRGB happen once on load (`Source`). After that each stage keeps its result with the
//! Recipe values it ran with; a render re-runs only from the first stage whose values changed.
//! Enhance and Remove background are done by the helper (`tools.rs`).

use std::sync::Arc;

use fast_image_resize::{images::Image as FrImage, images::ImageRef, FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer};
use image::{imageops, GrayImage, ImageBuffer, Rgba, RgbaImage};
use imageproc::{filter::gaussian_blur_f32, morphology::{grayscale_erode, Mask}};

use crate::enhance;
use crate::recipe::{CanvasSize, Orientation, PixelRect, Placement, Recipe};
use crate::tools::{ToolAtWork, Toolbox, ToolsAnswer, ENHANCE_FAILED};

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
    pub fn view(&self) -> ImageBuffer<Rgba<u8>, &[u8]> {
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
    /// The Crop, or else what Trim keeps, so that see-through edges don't count as size for Enhance (spec 6.8).
    Crop,
    Enhance,
    RemoveBackground,
    Edge,
    /// Again, for what Remove background made see-through.
    Trim,
    Resize,
}

const STAGES: [Stage; 8] = [
    Stage::Frame,
    Stage::Orientation,
    Stage::Crop,
    Stage::Enhance,
    Stage::RemoveBackground,
    Stage::Edge,
    Stage::Trim,
    Stage::Resize,
];
/// The stages up to here decide what there is to trim and place.
const LAST_TOOL: Stage = Stage::Edge;

/// What one stage does to its input, worked out from the Recipe. Equal keys mean the cached result is still good.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Key {
    Frame(u32),
    Orientation(Orientation),
    Crop(PixelRect),
    /// 1 is off.
    Enhance(u32),
    /// The Keep text value; `None` is off.
    RemoveBackground(Option<bool>),
    Edge(u8),
    /// The Orientation the image has; `None` is off.
    Trim(Option<Orientation>),
    /// Scale as raw bits, so the cache compares exactly what the Recipe stores.
    Resize(u64),
}

/// A stage's result.
#[derive(Clone)]
struct Staged {
    image: Image,
    /// Remove background is on and found no subject, so the image goes on as it was.
    uncut: bool,
    /// How far the Trim after the tools cut in from the sides that are the Source Image's left and top, or its top
    /// and left after a quarter turn.
    corner: (u32, u32),
}

/// `input` is `None` only for the first stage.
fn key(stage: Stage, r: &Recipe, input: Option<&Staged>) -> Key {
    let staged = || input.expect("only the Frame stage has no input");
    let input = || &staged().image;
    // Without a subject there is no cut to soften, and nothing new to trim.
    let cut = || r.remove_background.filter(|_| !staged().uncut);
    match stage {
        Stage::Frame => Key::Frame(r.frame),
        Stage::Orientation => Key::Orientation(r.orientation),
        Stage::Crop => Key::Crop(match r.crop {
            Some(rect) => rect,
            None if r.trim => trim_box(input()),
            None => whole(input()),
        }),
        Stage::Enhance => Key::Enhance(enhance::factor(r.enhance, input().width, input().height, r.output)),
        Stage::RemoveBackground => Key::RemoveBackground(r.remove_background.map(|b| b.keep_text)),
        Stage::Edge => Key::Edge(cut().map_or(0, |b| b.edge)),
        // Crop overrides Trim (spec 6.4). Without Remove background the Crop stage has trimmed already; Enhance may
        // have faded an edge to nothing, but the webview counts on exactly the enlarged size.
        Stage::Trim => Key::Trim((r.trim && r.crop.is_none() && cut().is_some()).then_some(r.orientation)),
        Stage::Resize => Key::Resize(r.placement.scale_percent.to_bits()),
    }
}

#[derive(Default)]
pub struct Pipeline {
    source: Option<Source>,
    /// `None` only in tests.
    tools: Option<Arc<Toolbox>>,
    /// Counts imports, so a render asked for with the previous image's Recipe can be told apart.
    image_id: u32,
    /// `cache[i]` is the result of `STAGES[i]`, with the key it ran with.
    cache: Vec<(Key, Staged)>,
    /// Stages the last render actually ran (for tests and timing logs).
    last_ran: Vec<Stage>,
}

impl Pipeline {
    pub fn new(tools: Arc<Toolbox>) -> Self {
        Pipeline { tools: Some(tools), ..Self::default() }
    }

    /// A Pipeline for the next image. It takes this one's place once nothing about that image can go wrong any
    /// more, so an import that fails or panics leaves the open one alone.
    pub fn for_next(&self, source: Source) -> Pipeline {
        Pipeline { source: Some(source), tools: self.tools.clone(), image_id: self.image_id + 1, ..Self::default() }
    }

    /// Returns the new image's id.
    #[cfg(test)]
    pub fn load(&mut self, source: Source) -> u32 {
        *self = self.for_next(source);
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
        self.run_to(Stage::Resize, recipe, &mut |_| {}).map(|done| done.image)
    }

    /// Runs the tools. The webview asks for this before it accepts a change, so that it hears of a failure first and
    /// its geometry knows the content's size. `at_work` hears of each tool as it starts.
    pub fn run_tools(&mut self, recipe: &Recipe, mut at_work: impl FnMut(ToolAtWork)) -> Result<ToolsAnswer, String> {
        match self.run_to(LAST_TOOL, recipe, &mut at_work) {
            // Without a subject the Trim after the tools doesn't run, so all of the image is kept.
            Ok(Staged { image, uncut, .. }) => Ok(ToolsAnswer::Done { trim_box: if uncut { whole(&image) } else { trim_box(&image) }, subject_found: !uncut }),
            Err(e) if e == ENHANCE_FAILED => Ok(ToolsAnswer::EnhanceFailed),
            Err(e) => Err(e),
        }
    }

    /// The result of stage `last`. Later stages stay cached when nothing before them changed.
    fn run_to(&mut self, last: Stage, recipe: &Recipe, at_work: &mut dyn FnMut(ToolAtWork)) -> Result<Staged, String> {
        let source = self.source.as_ref().ok_or("No image is open")?;
        self.last_ran.clear();
        let mut current: Option<Staged> = None;
        for (i, &stage) in STAGES.iter().enumerate() {
            let k = key(stage, recipe, current.as_ref());
            let cached = self.cache.get(i).filter(|(cached_key, _)| *cached_key == k).map(|(_, done)| done.clone());
            let out = match cached {
                Some(done) => done,
                None => {
                    self.cache.truncate(i);
                    let out = run(k, source, self.tools.as_deref(), current.as_ref(), at_work)?;
                    self.last_ran.push(stage);
                    self.cache.push((k, out.clone()));
                    out
                }
            };
            current = Some(out);
            if stage == last {
                break;
            }
        }
        Ok(current.expect("the pipeline has stages"))
    }
}

/// One stage's work. `at_work` hears of a tool only here, right where the helper is asked to run it.
fn run(
    key: Key,
    source: &Source,
    tools: Option<&Toolbox>,
    input: Option<&Staged>,
    at_work: &mut dyn FnMut(ToolAtWork),
) -> Result<Staged, String> {
    let (uncut, corner) = input.map_or((false, (0, 0)), |done| (done.uncut, done.corner));
    let input = || input.expect("only the Frame stage has no input").image.clone();
    let tools = || tools.ok_or("The tools aren't available");
    let image = match key {
        Key::Frame(frame) => source.frames.get(frame as usize).cloned().ok_or_else(|| format!("No frame {}", frame + 1))?,
        Key::Orientation(orientation) => orient(&input(), orientation),
        Key::Crop(rect) => cut(&input(), rect)?,
        Key::Enhance(1) | Key::RemoveBackground(None) | Key::Edge(0) | Key::Trim(None) => input(),
        Key::Enhance(factor) => {
            at_work(ToolAtWork::Enhance);
            tools()?.enhance(&input(), factor)?
        }
        Key::RemoveBackground(Some(keep_text)) => {
            let image = input();
            at_work(ToolAtWork::RemoveBackground);
            let cut_out = tools()?.remove_background(&image, keep_text)?;
            return Ok(Staged { uncut: cut_out.is_none(), image: cut_out.unwrap_or(image), corner: (0, 0) });
        }
        Key::Edge(px) => soften_edge(&input(), px),
        Key::Trim(Some(orientation)) => {
            let image = input();
            let rect = trim_box(&image);
            return Ok(Staged { image: cut(&image, rect)?, uncut, corner: source_corner(&image, rect, orientation) });
        }
        Key::Resize(scale) => resize_to_scale(&input(), corner, f64::from_bits(scale))?,
    };
    Ok(Staged { image, uncut, corner })
}

/// Shrinks what is visible by `px` and fades its edge over the same width, to remove halos (spec 6.7). The
/// image's own border is not an edge.
fn soften_edge(img: &Image, px: u8) -> Image {
    let alpha: Vec<u8> = img.rgba.iter().skip(3).step_by(4).copied().collect();
    let alpha = GrayImage::from_raw(img.width, img.height, alpha).expect("one value per pixel");
    let soft = gaussian_blur_f32(&grayscale_erode(&alpha, &Mask::disk(px)), f32::from(px) / 2.0);
    let mut rgba = img.rgba.to_vec();
    for (pixel, soft) in rgba.as_chunks_mut::<4>().0.iter_mut().zip(soft.as_raw()) {
        // The blur also spreads outwards, where there is nothing to show.
        pixel[3] = pixel[3].min(*soft);
    }
    Image::new(img.width, img.height, rgba)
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

/// How far `rect` lies in from the sides of `img` that its Orientation made of the Source Image's first ones.
/// Measured from there, a turn or flip changes nothing.
fn source_corner(img: &Image, rect: PixelRect, o: Orientation) -> (u32, u32) {
    let backwards_x = matches!(o.quarter_turns % 4, 1 | 2) != o.mirrored;
    let backwards_y = o.quarter_turns % 4 >= 2;
    (
        if backwards_x { img.width - rect.x - rect.width } else { rect.x },
        if backwards_y { img.height - rect.y - rect.height } else { rect.y },
    )
}

fn whole(img: &Image) -> PixelRect {
    PixelRect { x: 0, y: 0, width: img.width, height: img.height }
}

/// What Trim keeps. A fully transparent image keeps everything.
pub fn trim_box(img: &Image) -> PixelRect {
    let (w, h) = (img.width as usize, img.height as usize);
    let visible = |x: usize, y: usize| img.rgba[(y * w + x) * 4 + 3] != 0;
    let row = |y: &usize| (0..w).any(|x| visible(x, *y));
    let (Some(top), Some(bottom)) = ((0..h).find(row), (0..h).rfind(row)) else { return whole(img) };
    let column = |x: &usize| (top..=bottom).any(|y| visible(*x, y));
    let (Some(left), Some(right)) = ((0..w).find(column), (0..w).rfind(column)) else { return whole(img) };
    PixelRect { x: left as u32, y: top as u32, width: (right - left + 1) as u32, height: (bottom - top + 1) as u32 }
}

/// The Canvas as it is exported: the rendered content at its Placement, cut at the Canvas edges (spec 13.3).
/// The webview places the same bitmap at the same offset, so its preview at 100% view zoom shows these pixels.
pub fn compose(content: &Image, canvas: CanvasSize, placement: Placement) -> Image {
    let mut out = RgbaImage::new(canvas.width, canvas.height);
    // `replace` copies pixels unblended, so their exact values survive.
    imageops::replace(&mut out, &content.view(), placement.x.into(), placement.y.into());
    out.into()
}

/// Drawn size for a Scale: whole pixels, at least 1 (spec 6.2).
pub fn drawn_size(width: u32, height: u32, scale_percent: f64) -> (u32, u32) {
    drawn_size_of_cut((0, 0), width, height, scale_percent)
}

/// The same for what Trim took at `corner` (see `Staged`) out of a larger image. It goes from edge to edge on that
/// image's grid, so a side they share stays exactly where it is. The same rule as `rectOnGrid` in
/// src/editor/geometry.ts.
fn drawn_size_of_cut(corner: (u32, u32), width: u32, height: u32, scale_percent: f64) -> (u32, u32) {
    let side = |start: u32, length: u32| (on_grid(start + length, scale_percent) - on_grid(start, scale_percent)).max(1);
    (side(corner.0, width), side(corner.1, height))
}

/// Where a pixel edge comes to lie at the Scale, in whole Canvas pixels. The same rule as `onGrid` in
/// src/editor/geometry.ts; the millionth keeps halves from going either way with the last digit of a product.
fn on_grid(v: u32, scale_percent: f64) -> u32 {
    (v as f64 * scale_percent / 100.0 + 0.5 + 1e-6).floor() as u32
}

/// The only resizer in the app: Lanczos3, alpha-aware (spec 13.3).
fn resize_to_scale(img: &Image, corner: (u32, u32), scale_percent: f64) -> Result<Image, String> {
    let (w, h) = drawn_size_of_cut(corner, img.width, img.height, scale_percent);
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
    use std::sync::Mutex;

    use super::*;
    use crate::recipe::{EnhanceFactor, RemoveBackground};
    use crate::tools::Helper;

    /// The answer to `run_tools` when nothing failed and there is a subject, or no Remove background.
    fn kept(x: u32, y: u32, width: u32, height: u32) -> ToolsAnswer {
        ToolsAnswer::Done { trim_box: PixelRect { x, y, width, height }, subject_found: true }
    }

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
        r.placement.scale_percent = 50.0;
        p.render(&r).unwrap();
        assert_eq!(p.last_ran(), &[Stage::Resize]);
        r.crop = Some(PixelRect { x: 0, y: 0, width: 10, height: 10 });
        p.render(&r).unwrap();
        assert_eq!(p.last_ran(), &STAGES[2..]);
        r.frame = 1;
        p.render(&r).unwrap();
        assert_eq!(p.last_ran(), &STAGES);
    }

    /// A pipeline whose helper enlarges by repeating pixels and keeps only what is red, and a list of what it was
    /// asked to do: the command and the size of its input.
    fn pipeline_with_tools(frame: Image) -> (Pipeline, Arc<Mutex<Vec<String>>>) {
        let asked = Arc::new(Mutex::new(Vec::new()));
        let log = Arc::clone(&asked);
        let helper = Helper::fake(move |args| {
            let after = |name| args[args.iter().position(|a| *a == name).unwrap() + 1];
            let mut img = image::open(after("--in")).unwrap().into_rgba8();
            log.lock().unwrap().push(format!("{} {}×{}", args[0], img.width(), img.height()));
            if args[0] == "enhance" {
                let factor: u32 = after("--factor").parse().unwrap();
                img = imageops::resize(&img, img.width() * factor, img.height() * factor, imageops::FilterType::Nearest);
            } else {
                img.pixels_mut().filter(|p| p[0] < 200).for_each(|p| p[3] = 0);
                if img.pixels().all(|p| p[3] == 0) {
                    return Ok(br#"{"subjects":0}"#.into());
                }
            }
            img.save(after("--out")).unwrap();
            Ok(br#"{"subjects":1}"#.into())
        });
        let mut p = Pipeline::new(Arc::new(Toolbox::new(helper)));
        p.load(Source { frames: vec![frame] });
        (p, asked)
    }

    /// `red` pixels in a picture that is otherwise `ground`.
    fn drawn(width: u32, height: u32, ground: [u8; 4], red: impl Fn(u32, u32) -> bool) -> Image {
        let pixel = |i: u32| if red(i % width, i / width) { [255, 0, 0, 255] } else { ground };
        Image::new(width, height, (0..width * height).flat_map(pixel).collect())
    }

    #[test]
    fn see_through_edges_are_cut_before_enhance_and_decide_whether_it_runs() {
        let img = drawn(600, 600, [0; 4], |x, y| (100..400).contains(&x) && (50..200).contains(&y));
        let (mut p, asked) = pipeline_with_tools(img);
        let mut r = Recipe::untouched();
        r.enhance.on = true;
        // 600 px without Trim: large enough already.
        assert_eq!(p.run_tools(&r, |_| {}).unwrap(), kept(100, 50, 300, 150));
        assert!(asked.lock().unwrap().is_empty());
        r.trim = true;
        let out = p.render(&r).unwrap();
        assert_eq!((out.width, out.height), (600, 300));
        assert_eq!(*asked.lock().unwrap(), ["enhance 300×150"]);
        // Picking the factor that was suggested anyway changes nothing.
        r.enhance.factor = EnhanceFactor::X2;
        p.render(&r).unwrap();
        assert!(p.last_ran().is_empty());
    }

    #[test]
    fn a_run_tells_each_tool_as_it_starts_and_only_the_ones_that_really_run() {
        let img = drawn(100, 100, [0, 0, 99, 255], |x, y| (20..60).contains(&x) && (30..90).contains(&y));
        let (mut p, _) = pipeline_with_tools(img);
        let mut r = Recipe::untouched();
        r.enhance.on = true;
        r.remove_background = Some(RemoveBackground { keep_text: true, edge: 0 });
        let told = |p: &mut Pipeline, r: &Recipe| {
            let mut told = Vec::new();
            p.run_tools(r, |tool| told.push(tool)).unwrap();
            told
        };
        assert_eq!(told(&mut p, &r), [ToolAtWork::Enhance, ToolAtWork::RemoveBackground]);
        // Cached: nothing runs, so nothing is told.
        assert!(told(&mut p, &r).is_empty());
        // Edge is not a tool of the helper's.
        r.remove_background = Some(RemoveBackground { keep_text: true, edge: 2 });
        assert!(told(&mut p, &r).is_empty());
        r.remove_background = Some(RemoveBackground { keep_text: false, edge: 2 });
        assert_eq!(told(&mut p, &r), [ToolAtWork::RemoveBackground]);
        // Turning Enhance off runs Remove background again, but no Enhance.
        r.enhance.on = false;
        assert_eq!(told(&mut p, &r), [ToolAtWork::RemoveBackground]);
    }

    #[test]
    fn trim_runs_again_after_remove_background_and_edge_never_asks_the_helper() {
        let img = drawn(100, 100, [0, 0, 99, 255], |x, y| (20..60).contains(&x) && (30..90).contains(&y));
        let (mut p, asked) = pipeline_with_tools(img);
        let mut r = Recipe::untouched();
        r.trim = true;
        r.remove_background = Some(RemoveBackground { keep_text: true, edge: 0 });
        assert_eq!(p.run_tools(&r, |_| {}).unwrap(), kept(20, 30, 40, 60));
        // The render goes on from there.
        assert_eq!(p.render(&r).unwrap().width, 40);
        assert_eq!(p.last_ran(), &[Stage::Trim, Stage::Resize]);
        r.remove_background = Some(RemoveBackground { keep_text: true, edge: 3 });
        p.run_tools(&r, |_| {}).unwrap();
        assert_eq!(p.last_ran(), &[Stage::Edge]);
        assert_eq!(asked.lock().unwrap().len(), 1);
        // A Crop overrides Trim: what is cut out leaves empty space.
        r.crop = Some(PixelRect { x: 0, y: 0, width: 80, height: 100 });
        assert_eq!(p.render(&r).unwrap().width, 80);
    }

    #[test]
    fn without_a_subject_the_image_goes_on_uncut_and_the_answer_stays_the_same_from_the_cache() {
        // See-through on the left, so that an Edge or a second Trim would change something.
        let mut rgba = [0, 0, 99, 255].repeat(50 * 40);
        rgba.chunks_mut(50 * 4).for_each(|row| row[..10 * 4].fill(0));
        let (mut p, asked) = pipeline_with_tools(Image::new(50, 40, rgba));
        let mut r = Recipe::untouched();
        r.trim = true;
        let before = p.render(&r).unwrap();
        assert_eq!(before.width, 40);
        r.remove_background = Some(RemoveBackground { keep_text: false, edge: 3 });
        let all_of_it = ToolsAnswer::Done { trim_box: PixelRect { x: 0, y: 0, width: 40, height: 40 }, subject_found: false };
        assert_eq!(p.run_tools(&r, |_| {}).unwrap(), all_of_it);
        assert_eq!(p.run_tools(&r, |_| {}).unwrap(), all_of_it);
        assert!(p.last_ran().is_empty());
        assert_eq!(p.render(&r).unwrap(), before);
        // Still the same after a stage behind Remove background ran again.
        r.remove_background = Some(RemoveBackground { keep_text: false, edge: 1 });
        assert_eq!(p.run_tools(&r, |_| {}).unwrap(), all_of_it);
        assert_eq!(asked.lock().unwrap().len(), 1);
    }

    #[test]
    fn an_enhance_that_fails_has_an_answer_of_its_own_and_what_came_before_stays() {
        let mut p = Pipeline::new(Arc::new(Toolbox::new(Helper::none())));
        p.load(Source { frames: vec![solid(50, 50)] });
        let before = p.render(&Recipe::untouched()).unwrap();
        let mut r = Recipe::untouched();
        r.enhance.on = true;
        assert_eq!(p.run_tools(&r, |_| {}).unwrap(), ToolsAnswer::EnhanceFailed);
        assert_eq!(p.render(&r).unwrap_err(), ENHANCE_FAILED);
        assert_eq!(p.render(&Recipe::untouched()).unwrap(), before);
        // Any other failure stays an error.
        r.frame = 5;
        assert!(p.run_tools(&r, |_| {}).is_err());
    }

    #[test]
    fn edge_shrinks_and_softens_the_cut_but_not_the_images_own_border() {
        // Visible from the left border to x = 20.
        let img = drawn(40, 40, [0; 4], |x, _| x < 20);
        for px in 1..=3u8 {
            let soft = soften_edge(&img, px);
            let alpha = |x: usize| soft.rgba[(20 * 40 + x) * 4 + 3];
            let row: Vec<u8> = (0..40).map(alpha).collect();
            assert_eq!(row[..10], [255; 10], "{px}");
            assert!(row.is_sorted_by(|a, b| a >= b), "{px}: {row:?}");
            let edge = usize::from(20 - px);
            // Half gone at the new edge, a real fade around it, and nothing past the old one.
            assert!(row[edge - 1] > 127 && row[edge] < 128, "{px}: {row:?}");
            assert!(row.iter().filter(|a| (1..255).contains(*a)).count() >= usize::from(px), "{px}: {row:?}");
            assert!(row[20..].iter().all(|a| *a == 0), "{px}");
            assert_eq!(soft.rgba[..3], [255, 0, 0]);
        }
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
    fn a_cut_out_is_resized_from_edge_to_edge_on_the_grid_of_its_image() {
        // The same numbers as in "a cut-out's drawn size is the one Rust renders" in src/editor/geometry.test.ts.
        let subject = PixelRect { x: 5, y: 7, width: 21, height: 13 };
        let toolbox = Toolbox::all_working(Helper::fake(move |args| {
            let after = |name| args[args.iter().position(|a| *a == name).unwrap() + 1];
            let mut img = image::open(after("--in")).unwrap().into_rgba8();
            for (x, y, pixel) in img.enumerate_pixels_mut() {
                let inside = (subject.x..subject.x + subject.width).contains(&x) && (subject.y..subject.y + subject.height).contains(&y);
                pixel[3] = if inside { 255 } else { 0 };
            }
            img.save(after("--out")).unwrap();
            Ok(br#"{"subjects":1}"#.into())
        }));
        let mut p = Pipeline::new(Arc::new(toolbox));
        p.load(Source { frames: vec![Image::new(40, 30, [200, 10, 10, 255].repeat(1200))] });
        for (scale, width, height) in [(50.0, 10, 6), (47.4, 10, 6), (30.0, 6, 4), (90.0, 18, 12), (3.0, 1, 1)] {
            let mut r = Recipe::untouched();
            r.placement.scale_percent = scale;
            r.trim = true;
            r.remove_background = Some(RemoveBackground { keep_text: false, edge: 0 });
            let out = p.render(&r).unwrap();
            assert_eq!((out.width, out.height), (width, height), "at {scale}%");
        }
    }

    #[test]
    fn turning_an_image_leaves_the_corner_of_its_cut_out_where_it_was() {
        let clear_but_for_the_subject = |x, y| {
            let mut img = RgbaImage::new(40, 30);
            imageops::replace(&mut img, &RgbaImage::from_pixel(21, 13, image::Rgba([9, 9, 9, 255])), x, y);
            Image::from(img)
        };
        let source = clear_but_for_the_subject(5, 7);
        for quarter_turns in 0..4 {
            for mirrored in [false, true] {
                let o = Orientation { quarter_turns, mirrored };
                let turned = orient(&source, o);
                let corner = if quarter_turns % 2 == 0 { (5, 7) } else { (7, 5) };
                assert_eq!(source_corner(&turned, trim_box(&turned), o), corner, "{o:?}");
            }
        }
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
        let trim = |img: &Image| cut(img, trim_box(img)).unwrap();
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
