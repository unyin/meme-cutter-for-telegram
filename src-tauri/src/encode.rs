//! Encoding for Telegram (spec 2, 9.2): the composed Canvas in, a file no larger than the cap out.
//! Both encoders leave the transparency channel out by themselves when every pixel is opaque.

use libwebp_sys::{
    WebPConfig, WebPEncode, WebPMemoryWrite, WebPMemoryWriter, WebPMemoryWriterClear, WebPMemoryWriterInit, WebPPicture,
    WebPPictureFree, WebPPictureImportRGBA,
};
use oxipng::{BitDepth, ColorType, Options, RawImage};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::pipeline::Image;
use crate::recipe::Output;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Format {
    Webp,
    Png,
}

impl Format {
    pub fn extension(self) -> &'static str {
        match self {
            Format::Webp => "webp",
            Format::Png => "png",
        }
    }
}

/// The largest file the app writes, in bytes. A KB is 1000 bytes here, which keeps both under the bot's own
/// limits (512 and 128 KB of 1024 bytes).
pub fn cap(output: Output) -> usize {
    match output {
        Output::Sticker => 512_000,
        Output::PackIcon => 128_000,
    }
}

#[derive(Debug)]
pub struct Encoded {
    pub bytes: Vec<u8>,
    /// `None` is lossless.
    pub quality: Option<u8>,
}

/// The result may still be over `cap`: a PNG because it is only ever lossless, a WebP only in theory.
pub fn encode(img: &Image, format: Format, cap: usize) -> Result<Encoded, String> {
    match format {
        Format::Webp => webp_within(img, cap),
        Format::Png => Ok(Encoded { bytes: png(img)?, quality: None }),
    }
}

/// Lossless, or else the highest quality that fits.
fn webp_within(img: &Image, cap: usize) -> Result<Encoded, String> {
    let mut encoded = Encoded { bytes: webp(img, None)?, quality: None };
    for quality in (0..=100).rev() {
        if encoded.bytes.len() <= cap {
            break;
        }
        encoded = Encoded { bytes: webp(img, Some(quality))?, quality: Some(quality) };
    }
    Ok(encoded)
}

/// `quality` 0–100, or `None` for lossless.
fn webp(img: &Image, quality: Option<u8>) -> Result<Vec<u8>, String> {
    const FAILED: &str = "The WebP encoder failed.";
    let mut config = WebPConfig::new().map_err(|()| FAILED)?;
    config.method = 4;
    match quality {
        Some(q) => config.quality = q.into(),
        None => config.lossless = 1,
    }
    let mut picture = WebPPicture::new().map_err(|()| FAILED)?;
    picture.use_argb = 1;
    picture.width = img.width as i32;
    picture.height = img.height as i32;
    let mut writer = std::mem::MaybeUninit::<WebPMemoryWriter>::uninit();
    // SAFETY: `Image::new` checked that the pixels are width × height × 4 bytes. `writer` is initialised before
    // use, outlives the encode, and is read only up to the size it reports. Both are freed exactly once.
    unsafe {
        WebPMemoryWriterInit(writer.as_mut_ptr());
        picture.writer = Some(WebPMemoryWrite);
        picture.custom_ptr = writer.as_mut_ptr().cast();
        let done = WebPPictureImportRGBA(&mut picture, img.rgba.as_ptr(), picture.width * 4) != 0
            && WebPEncode(&config, &mut picture) != 0;
        let written = writer.assume_init_mut();
        let bytes = done.then(|| std::slice::from_raw_parts(written.mem, written.size).to_vec());
        WebPMemoryWriterClear(written);
        WebPPictureFree(&mut picture);
        bytes.ok_or_else(|| FAILED.into())
    }
}

fn png(img: &Image) -> Result<Vec<u8>, String> {
    let failed = |e| format!("The PNG encoder failed: {e}");
    // Colours under fully transparent pixels can't be seen, so they may change (libwebp does the same).
    let options = Options { optimize_alpha: true, ..Options::from_preset(3) };
    RawImage::new(img.width, img.height, ColorType::RGBA, BitDepth::Eight, img.rgba.to_vec())
        .and_then(|raw| raw.create_optimized_png(&options))
        .map_err(failed)
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;
    use std::time::Instant;

    use image::codecs::{png::PngDecoder, webp::WebPDecoder};
    use image::{DynamicImage, ImageDecoder};

    use super::*;
    use crate::import::tests::{import, test_set, TEST_SET_IMAGES};
    use crate::pipeline::{compose, trim_box, Pipeline, Source};
    use crate::suggestion::suggest;

    const FORMATS: [Format; 2] = [Format::Webp, Format::Png];

    /// Random bytes from a small generator (xorshift), so every run encodes the same picture.
    fn noise(width: u32, height: u32, opaque: bool) -> Image {
        let mut state = 0x9E37_79B9_u32;
        let mut rgba: Vec<u8> = (0..width * height * 4)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 17;
                state ^= state << 5;
                (state >> 24) as u8
            })
            .collect();
        if opaque {
            rgba.iter_mut().skip(3).step_by(4).for_each(|a| *a = 255);
        }
        Image::new(width, height, rgba)
    }

    /// The file's pixels and whether it has a transparency channel. Fails on an animation or another format.
    fn decode(bytes: &[u8], format: Format) -> (Image, bool) {
        fn read(decoder: impl ImageDecoder) -> (Image, bool) {
            let img = DynamicImage::from_decoder(decoder).unwrap();
            let has_alpha = img.color().has_alpha();
            (img.into_rgba8().into(), has_alpha)
        }
        match format {
            Format::Webp => {
                let decoder = WebPDecoder::new(Cursor::new(bytes)).unwrap();
                assert!(!decoder.has_animation());
                read(decoder)
            }
            Format::Png => {
                let decoder = PngDecoder::new(Cursor::new(bytes)).unwrap();
                assert!(!decoder.is_apng().unwrap());
                read(decoder)
            }
        }
    }

    /// Fully transparent pixels as clear black: their colour can't be seen and the encoders may change it.
    fn visible(img: &Image) -> Vec<[u8; 4]> {
        img.rgba.chunks_exact(4).map(|p| if p[3] == 0 { [0; 4] } else { p.try_into().unwrap() }).collect()
    }

    /// Takes one frame through Suggestion, render, compose and both encoders, and checks Telegram's rules (spec 2).
    fn check_rules(name: &str, frame: Image) {
        let content = trim_box(&frame);
        let mut pipeline = Pipeline::default();
        pipeline.load(Source { frames: vec![frame] });
        for output in [Output::Sticker, Output::PackIcon] {
            let recipe = suggest(content.width, content.height, output, false);
            let composed = compose(&pipeline.render(&recipe).unwrap(), recipe.canvas, recipe.placement);
            for format in FORMATS {
                let what = format!("{name} {output:?} {format:?}");
                let start = Instant::now();
                let encoded = encode(&composed, format, cap(output)).unwrap();
                eprintln!("{what}: {} bytes, quality {:?}, {:?}", encoded.bytes.len(), encoded.quality, start.elapsed());
                let (img, has_alpha) = decode(&encoded.bytes, format);
                match output {
                    Output::Sticker => {
                        assert_eq!(img.width.max(img.height), 512, "{what}");
                        assert!(img.width.min(img.height) >= 1, "{what}");
                    }
                    Output::PackIcon => assert_eq!((img.width, img.height), (100, 100), "{what}"),
                }
                assert!(encoded.bytes.len() <= cap(output), "{what}: {} bytes", encoded.bytes.len());
                assert_eq!(has_alpha, composed.rgba.iter().skip(3).step_by(4).any(|a| *a != 255), "{what}");
                assert!(encoded.quality.is_some() || visible(&img) == visible(&composed), "{what}: the pixels changed");
            }
        }
    }

    #[test]
    fn test_set_files_follow_the_rules() {
        for file in TEST_SET_IMAGES {
            let Some(path) = test_set(file) else { continue };
            check_rules(file, import(&path).unwrap().frames.swap_remove(0));
        }
    }

    /// The same check without the test set, which is missing in CI.
    #[test]
    fn drawn_shapes_follow_the_rules() {
        let gradient = |w: u32, h: u32, alpha: fn(u32) -> u8| {
            Image::new(w, h, (0..w * h).flat_map(|i| [(i % w) as u8, (i / w) as u8, 90, alpha(i % w)]).collect())
        };
        for (w, h) in [(1, 1), (40, 40), (511, 513), (1039, 140), (3, 1280), (1080, 1071)] {
            check_rules(&format!("opaque {w}×{h}"), gradient(w, h, |_| 255));
            check_rules(&format!("see-through {w}×{h}"), gradient(w, h, |x| if x % 7 == 3 { 0 } else { 200 }));
        }
    }

    #[test]
    fn webp_steps_down_to_the_highest_quality_that_fits() {
        let img = noise(512, 512, true);
        let start = Instant::now();
        let encoded = encode(&img, Format::Webp, 200_000).unwrap();
        eprintln!("noise under 200 KB: quality {:?}, {:?}", encoded.quality, start.elapsed());
        let quality = encoded.quality.unwrap();
        assert!(encoded.bytes.len() <= 200_000);
        assert!(webp(&img, Some(quality + 1)).unwrap().len() > 200_000);
        let (back, has_alpha) = decode(&encoded.bytes, Format::Webp);
        assert_eq!((back.width, back.height, has_alpha), (512, 512, false));
    }

    /// Noise in the colours and in the transparency, which WebP stores losslessly: nothing is harder to encode.
    #[test]
    fn the_worst_case_fits_as_lossy_webp_but_not_as_png() {
        for opaque in [true, false] {
            let img = noise(512, 512, opaque);
            let lowest = webp(&img, Some(0)).unwrap().len();
            let start = Instant::now();
            let encoded = encode(&img, Format::Webp, cap(Output::Sticker)).unwrap();
            eprintln!("noise, opaque {opaque}: lowest quality {lowest} bytes; chosen {:?} in {:?}", encoded.quality, start.elapsed());
            assert!(lowest <= cap(Output::Sticker));
            assert!(encoded.bytes.len() <= cap(Output::Sticker));
            assert!(encode(&img, Format::Png, cap(Output::Sticker)).unwrap().bytes.len() > cap(Output::Sticker));
        }
    }
}
