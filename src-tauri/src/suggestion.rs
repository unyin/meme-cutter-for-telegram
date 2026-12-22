//! The Suggestion: the Recipe the app proposes for a new Source Image (spec 3).
//! Enhance joins it in the macOS tools milestone (TKT-41).

use crate::pipeline::drawn_size;
use crate::recipe::{CanvasSize, Output, Placement, Recipe};

pub const STICKER_SIDE: u32 = 512;
pub const PACK_ICON_SIDE: u32 = 100;

/// `width` × `height` is the content after Trim.
pub fn suggest(width: u32, height: u32, output: Output) -> Recipe {
    let target = match output {
        Output::Sticker => STICKER_SIDE,
        Output::PackIcon => PACK_ICON_SIDE,
    };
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
        let r = suggest(1024, 768, Output::Sticker);
        assert_eq!(parts(&r), ((512, 384), (0, 0)));
        assert_eq!(r.placement.scale_percent, 50.0);
        assert!(r.trim);
    }

    #[test]
    fn small_sticker_stays_at_100_percent_centred() {
        let r = suggest(40, 20, Output::Sticker);
        assert_eq!(parts(&r), ((512, 256), (236, 118)));
        assert_eq!(r.placement.scale_percent, 100.0);
    }

    #[test]
    fn pack_icon_fits_inside_100() {
        let r = suggest(1000, 500, Output::PackIcon);
        assert_eq!(parts(&r), ((100, 100), (0, 25)));
        assert_eq!(r.placement.scale_percent, 10.0);
        assert_eq!(parts(&suggest(40, 20, Output::PackIcon)), ((100, 100), (30, 40)));
    }

    /// The Telegram size rules hold for every shape, and nothing hangs off the Canvas.
    #[test]
    fn rules_hold_for_every_size() {
        let sides = (1..=5120).step_by(37).chain([511, 512, 513, 5119, 5120]);
        for w in sides {
            for h in [1, 2, 99, 100, 101, 333, 511, 512, 513, 1071, 5119, 5120] {
                let s = suggest(w, h, Output::Sticker);
                assert_eq!(s.canvas.width.max(s.canvas.height), 512, "{w}×{h}");
                assert!(s.canvas.width.min(s.canvas.height) >= 1, "{w}×{h}");
                for r in [s, suggest(w, h, Output::PackIcon)] {
                    let (dw, dh) = drawn_size(w, h, r.placement.scale_percent);
                    let (x, y) = (r.placement.x, r.placement.y);
                    assert!(x >= 0 && x + dw as i32 <= r.canvas.width as i32, "{w}×{h} {r:?}");
                    assert!(y >= 0 && y + dh as i32 <= r.canvas.height as i32, "{w}×{h} {r:?}");
                }
            }
        }
    }
}
