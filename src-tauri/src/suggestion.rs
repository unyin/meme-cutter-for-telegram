//! The Suggestion: the Recipe the app proposes for a new Source Image (spec 3).

use crate::enhance;
use crate::pipeline::drawn_size;
use crate::recipe::{CanvasSize, Enhance, EnhanceFactor, Output, Placement, Recipe};

pub const STICKER_SIDE: u32 = 512;
pub const PACK_ICON_SIDE: u32 = 100;

/// The longest side the content should reach.
pub fn target(output: Output) -> u32 {
    match output {
        Output::Sticker => STICKER_SIDE,
        Output::PackIcon => PACK_ICON_SIDE,
    }
}

/// `width` × `height` is the content after Trim. `can_enhance` says whether Enhance works on this computer.
pub fn suggest(width: u32, height: u32, output: Output, can_enhance: bool) -> Recipe {
    let target = target(output);
    let factor = enhance::suggested(width, height, output).filter(|_| can_enhance);
    // The enlarged image counts as 100% (spec 6.8).
    let (width, height) = (width * factor.unwrap_or(1), height * factor.unwrap_or(1));
    let longest = width.max(height);
    let scale_percent = (target as f64 * 100.0 / longest as f64).min(100.0);
    let (w, h) = drawn_size(width, height, scale_percent);
    let canvas = match output {
        Output::PackIcon => CanvasSize { width: target, height: target },
        // Shrunk to fit: the Canvas is the drawn content, so rounding can't leave a gap or an overhang.
        Output::Sticker if longest >= target => CanvasSize { width: w, height: h },
        // Smaller than a Sticker: the Canvas keeps the content's proportions, with space around it.
        Output::Sticker => {
            let side = |s: u32| ((target as f64 * s as f64 / longest as f64).round() as u32).max(1);
            CanvasSize { width: side(width), height: side(height) }
        }
    };
    let centred = |canvas: u32, content: u32| (canvas as i32 - content as i32).div_euclid(2);
    Recipe {
        output,
        trim: true,
        enhance: Enhance { on: factor.is_some(), factor: EnhanceFactor::Suggested },
        canvas,
        placement: Placement { scale_percent, x: centred(canvas.width, w), y: centred(canvas.height, h) },
        ..Recipe::untouched()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parts(r: &Recipe) -> ((u32, u32), (i32, i32)) {
        ((r.canvas.width, r.canvas.height), (r.placement.x, r.placement.y))
    }

    #[test]
    fn large_sticker_fills_its_canvas() {
        let r = suggest(1024, 768, Output::Sticker, true);
        assert_eq!(parts(&r), ((512, 384), (0, 0)));
        assert_eq!(r.placement.scale_percent, 50.0);
        assert!(r.trim && !r.enhance.on);
    }

    #[test]
    fn small_sticker_stays_at_100_percent_centred() {
        let r = suggest(40, 20, Output::Sticker, false);
        assert_eq!(parts(&r), ((512, 256), (236, 118)));
        assert_eq!(r.placement.scale_percent, 100.0);
    }

    #[test]
    fn small_images_are_enhanced_to_fill_the_canvas_where_that_works() {
        let r = suggest(40, 20, Output::Sticker, true); // 16×: 640 × 320
        assert_eq!((parts(&r), r.placement.scale_percent, r.enhance.on), (((512, 256), (0, 0)), 80.0, true));
        let r = suggest(10, 20, Output::Sticker, true); // 16× isn't enough: 160 × 320
        assert_eq!((parts(&r), r.placement.scale_percent), (((256, 512), (48, 96)), 100.0));
        let r = suggest(40, 20, Output::PackIcon, true); // 4×: 160 × 80
        assert_eq!((parts(&r), r.placement.scale_percent), (((100, 100), (0, 25)), 62.5));
        assert!(!suggest(300, 200, Output::PackIcon, true).enhance.on);
    }

    #[test]
    fn pack_icon_fits_inside_100() {
        let r = suggest(1000, 500, Output::PackIcon, true);
        assert_eq!(parts(&r), ((100, 100), (0, 25)));
        assert_eq!(r.placement.scale_percent, 10.0);
        assert_eq!(parts(&suggest(40, 20, Output::PackIcon, false)), ((100, 100), (30, 40)));
    }

    /// The Telegram size rules hold for every shape, and nothing hangs off the Canvas.
    #[test]
    fn rules_hold_for_every_size() {
        let sides = (1..=5120).step_by(37).chain([511, 512, 513, 5119, 5120]);
        for w in sides {
            for h in [1, 2, 99, 100, 101, 333, 511, 512, 513, 1071, 5119, 5120] {
                for (output, can_enhance) in [(Output::Sticker, false), (Output::Sticker, true), (Output::PackIcon, false), (Output::PackIcon, true)] {
                    let r = suggest(w, h, output, can_enhance);
                    if output == Output::Sticker {
                        assert_eq!(r.canvas.width.max(r.canvas.height), 512, "{w}×{h}");
                        assert!(r.canvas.width.min(r.canvas.height) >= 1, "{w}×{h}");
                    }
                    let factor = enhance::factor(r.enhance, w, h, output);
                    let (dw, dh) = drawn_size(w * factor, h * factor, r.placement.scale_percent);
                    let (x, y) = (r.placement.x, r.placement.y);
                    assert!(x >= 0 && x + dw as i32 <= r.canvas.width as i32, "{w}×{h} {r:?}");
                    assert!(y >= 0 && y + dh as i32 <= r.canvas.height as i32, "{w}×{h} {r:?}");
                }
            }
        }
    }
}
