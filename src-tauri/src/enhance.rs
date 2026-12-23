//! When Enhance is offered and by which factor (spec 6.8). `src/editor/enhance.ts` has the same rules for the
//! buttons; a test on each side compares it with `src/editor/enhance.fixture.json`.

use crate::recipe::{Enhance, EnhanceFactor, Output};
use crate::suggestion::target;

const FACTORS: [u32; 4] = [2, 4, 8, 16];
/// 8× and 16× take two passes, and the second one's input must stay small. The same limit is in
/// `src/editor/enhance.ts`, in the helper (`maxInputForTwoPasses`, which refuses more), in helper/CONTRACT.md and
/// in spec 6.8.
const MAX_FOR_TWO_PASSES: u32 = 256;

/// The smallest factor that brings the longest side to the target, else the biggest one; `None` when the image
/// is large enough already.
pub fn suggested(width: u32, height: u32, output: Output) -> Option<u32> {
    let (longest, target) = (width.max(height), target(output));
    (longest < target).then(|| FACTORS.into_iter().find(|f| longest * f >= target).unwrap_or(16))
}

/// The factor Enhance runs with on an image of this size; 1 when it is off or not offered. A picked factor that
/// this size doesn't allow falls back to the suggested one.
pub fn factor(enhance: Enhance, width: u32, height: u32, output: Output) -> u32 {
    let Some(suggested) = suggested(width, height, output).filter(|_| enhance.on) else { return 1 };
    let picked = match enhance.factor {
        EnhanceFactor::Suggested => return suggested,
        EnhanceFactor::X2 => 2,
        EnhanceFactor::X4 => 4,
        EnhanceFactor::X8 => 8,
        EnhanceFactor::X16 => 16,
    };
    if picked > 4 && width.max(height) > MAX_FOR_TWO_PASSES { suggested } else { picked }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// To write the file again after a change: `WRITE_FIXTURE=1 cargo test the_webview_has_the_same_rules`.
    #[test]
    fn the_webview_has_the_same_rules() {
        use EnhanceFactor::*;
        let mut rows = Vec::new();
        for output in [Output::Sticker, Output::PackIcon] {
            for size in [1, 6, 7, 12, 13, 25, 31, 32, 49, 50, 63, 64, 99, 100, 127, 128, 255, 256, 257, 511, 512, 600] {
                let factors = [Suggested, X2, X4, X8, X16].map(|f| factor(Enhance { on: true, factor: f }, 1, size, output));
                rows.push(serde_json::json!({ "output": output, "size": size, "factors": factors }));
            }
        }
        let rows = serde_json::to_string(&rows).unwrap();
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../src/editor/enhance.fixture.json");
        if std::env::var_os("WRITE_FIXTURE").is_some() {
            std::fs::write(path, &rows).unwrap();
        }
        assert_eq!(std::fs::read_to_string(path).unwrap(), rows);
    }

    #[test]
    fn the_suggested_factor_is_the_smallest_that_reaches_the_target() {
        let of = |w, h, output| suggested(w, h, output);
        assert_eq!(of(300, 511, Output::Sticker), Some(2));
        assert_eq!(of(255, 20, Output::Sticker), Some(4));
        assert_eq!(of(40, 40, Output::Sticker), Some(16));
        assert_eq!(of(10, 10, Output::Sticker), Some(16));
        assert_eq!(of(512, 3, Output::Sticker), None);
        assert_eq!(of(40, 40, Output::PackIcon), Some(4));
        assert_eq!(of(100, 40, Output::PackIcon), None);
    }

    #[test]
    fn a_picked_factor_sticks_until_the_size_rules_it_out() {
        let with = |on, factor_: EnhanceFactor, size| factor(Enhance { on, factor: factor_ }, size, size, Output::Sticker);
        assert_eq!(with(true, EnhanceFactor::X16, 256), 16);
        assert_eq!(with(true, EnhanceFactor::X16, 257), 2);
        assert_eq!(with(true, EnhanceFactor::X4, 511), 4);
        assert_eq!(with(true, EnhanceFactor::X4, 512), 1);
        assert_eq!(with(false, EnhanceFactor::X4, 100), 1);
    }
}
