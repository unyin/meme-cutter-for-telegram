//! Import: file bytes in, upright sRGB frames out (spec 4.2–4.4).
//!
//! The format comes from the contents, never the extension. Everything that can go wrong goes wrong here,
//! before the open image is touched, so a failed import never replaces it.

use std::fs::File;
use std::io::{BufReader, Cursor};
use std::path::Path;

use image::codecs::{gif::GifDecoder, webp::WebPDecoder};
use image::metadata::Orientation;
use image::{AnimationDecoder, DynamicImage, ExtendedColorType, Frames, ImageDecoder, ImageFormat, ImageReader, RgbImage, RgbaImage};
use moxcms::{ColorProfile, DataColorSpace, Layout, TransformOptions};
use zune_jpeg::zune_core::{bytestream::ZCursor, colorspace::ColorSpace, options::DecoderOptions};

use crate::pipeline::Image;

/// Either side over this is rejected before decoding (spec 4.2).
pub const MAX_SIDE: u32 = 5120;
/// Decoded frames are kept in memory for instant frame switching; past this the rest are left out, with a note.
const MAX_ANIMATION_BYTES: usize = 1 << 30;

const CMYK_NOTE: &str = "Converted from CMYK to RGB. Colours may differ slightly.";

#[derive(Debug)]
pub struct Imported {
    /// At least one; all the same size. More than one only for an animated GIF or WebP.
    pub frames: Vec<Image>,
    /// Neutral notes for the notice strip (spec 7).
    pub notes: Vec<String>,
}

/// Reads a file, refusing anything that isn't an image before loading all of it.
pub fn read_file(path: &Path, name: &str) -> Result<Vec<u8>, String> {
    let cant = |e: std::io::Error| format!("Can't open {name}: {e}");
    let file = File::open(path).map_err(cant)?;
    if file.metadata().map_err(cant)?.is_dir() {
        return Err(format!("{name} is a folder, not an image."));
    }
    let reader = ImageReader::new(BufReader::new(file)).with_guessed_format().map_err(cant)?;
    reader.format().and_then(format_name).ok_or_else(|| not_an_image(name))?;
    std::fs::read(path).map_err(cant)
}

/// Decodes a whole file. `extension` is only compared with the real format, for the wrong-extension note.
pub fn decode(name: &str, extension: Option<&str>, bytes: &[u8]) -> Result<Imported, String> {
    let format = image::guess_format(bytes).map_err(|_| not_an_image(name))?;
    let real_name = format_name(format).ok_or_else(|| not_an_image(name))?;
    let cant = |e: image::ImageError| format!("Can't open {name}: {e}");

    let mut notes = Vec::new();
    if extension.is_some_and(|ext| format_of_extension(ext) != Some(format)) {
        notes.push(format!("{name} is really a {real_name} file. Opened anyway."));
    }

    let frames = match format {
        ImageFormat::Gif => {
            let decoder = GifDecoder::new(Cursor::new(bytes)).map_err(cant)?;
            animation(decoder, name, &mut notes)?
        }
        ImageFormat::WebP => {
            let decoder = WebPDecoder::new(Cursor::new(bytes)).map_err(cant)?;
            if decoder.has_animation() { animation(decoder, name, &mut notes)? } else { vec![still(decoder, bytes, format, name, &mut notes)?] }
        }
        _ => {
            let decoder = ImageReader::with_format(Cursor::new(bytes), format).into_decoder().map_err(cant)?;
            vec![still(decoder, bytes, format, name, &mut notes)?]
        }
    };
    Ok(Imported { frames, notes })
}

fn still(mut decoder: impl ImageDecoder, bytes: &[u8], format: ImageFormat, name: &str, notes: &mut Vec<String>) -> Result<Image, String> {
    check_size(&decoder, name)?;
    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let icc = decoder.icc_profile().ok().flatten();
    let jpeg_cmyk = format == ImageFormat::Jpeg && is_cmyk_jpeg(bytes);
    if jpeg_cmyk || matches!(decoder.original_color_type(), ExtendedColorType::Cmyk8 | ExtendedColorType::Cmyk16) {
        notes.push(CMYK_NOTE.into());
    }
    let profiled = if jpeg_cmyk { icc.as_deref().and_then(|icc| cmyk_jpeg_with_profile(bytes, icc)) } else { None };
    let decoded = match profiled {
        Some(rgb) => DynamicImage::ImageRgb8(rgb),
        // Includes a CMYK JPEG with no usable profile: the `image` crate's simple formula.
        None => DynamicImage::from_decoder(decoder).map_err(|e| format!("Can't open {name}: {e}"))?,
    };
    Ok(finish(decoded, icc.as_deref(), orientation))
}

fn animation<'a>(mut decoder: impl ImageDecoder + AnimationDecoder<'a>, name: &str, notes: &mut Vec<String>) -> Result<Vec<Image>, String> {
    check_size(&decoder, name)?;
    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let icc = decoder.icc_profile().ok().flatten();
    let (width, height) = decoder.dimensions();
    let max_frames = (MAX_ANIMATION_BYTES / (width as usize * height as usize * 4).max(1)).max(1);
    collect_frames(decoder.into_frames(), max_frames, name, notes, |img| finish(DynamicImage::ImageRgba8(img), icc.as_deref(), orientation))
}

/// A file cut off part-way keeps the frames before the damage; with none at all it is an error.
fn collect_frames(
    frames: Frames,
    max_frames: usize,
    name: &str,
    notes: &mut Vec<String>,
    finish: impl Fn(RgbaImage) -> Image,
) -> Result<Vec<Image>, String> {
    let mut out = Vec::new();
    for frame in frames {
        match frame {
            Ok(_) if out.len() == max_frames => {
                notes.push(format!("Long animation: only the first {max_frames} frames were loaded."));
                break;
            }
            Ok(frame) => out.push(finish(frame.into_buffer())),
            Err(e) if out.is_empty() => return Err(format!("Can't open {name}: {e}")),
            Err(_) => break,
        }
    }
    if out.is_empty() { Err(format!("Can't open {name}: it has no frames")) } else { Ok(out) }
}

fn check_size(decoder: &impl ImageDecoder, name: &str) -> Result<(), String> {
    let (w, h) = decoder.dimensions();
    if w > MAX_SIDE || h > MAX_SIDE {
        return Err(format!("{name} is too large ({w}×{h} px). Shrink it to {MAX_SIDE} px or less on each side, then open it again."));
    }
    Ok(())
}

/// sRGB, then upright (spec 4.3).
fn finish(decoded: DynamicImage, icc: Option<&[u8]>, orientation: Orientation) -> Image {
    let mut upright = DynamicImage::ImageRgba8(to_srgb(decoded, icc));
    upright.apply_orientation(orientation);
    let rgba = upright.into_rgba8();
    let (w, h) = rgba.dimensions();
    Image::new(w, h, rgba.into_raw())
}

/// Untagged means sRGB, and so does a profile that is broken or doesn't match the pixels.
fn to_srgb(decoded: DynamicImage, icc: Option<&[u8]>) -> RgbaImage {
    let is_gray = !decoded.color().has_color();
    let rgba = decoded.into_rgba8();
    let Some(profile) = icc.and_then(|icc| ColorProfile::new_from_slice(icc).ok()) else { return rgba };
    let (layout, source) = match profile.color_space {
        DataColorSpace::Rgb => (Layout::Rgba, None),
        DataColorSpace::Gray if is_gray => (Layout::GrayAlpha, Some(rgba.pixels().flat_map(|p| [p[0], p[3]]).collect::<Vec<u8>>())),
        _ => return rgba,
    };
    let mut out = RgbaImage::new(rgba.width(), rgba.height());
    let converted = profile
        .create_transform_8bit(layout, &ColorProfile::new_srgb(), Layout::Rgba, TransformOptions::default())
        .and_then(|t| t.transform(source.as_deref().unwrap_or(&rgba), &mut out));
    if converted.is_ok() { out } else { rgba }
}

fn is_cmyk_jpeg(bytes: &[u8]) -> bool {
    let mut decoder = zune_jpeg::JpegDecoder::new(ZCursor::new(bytes));
    decoder.decode_headers().is_ok() && matches!(decoder.input_colorspace(), Some(ColorSpace::CMYK | ColorSpace::YCCK))
}

/// The `image` crate ignores embedded CMYK profiles, so this path decodes to CMYK itself (spec 4.3).
/// `None` when the profile can't be used; the caller falls back to the simple formula.
fn cmyk_jpeg_with_profile(bytes: &[u8], icc: &[u8]) -> Option<RgbImage> {
    let profile = ColorProfile::new_from_slice(icc).ok().filter(|p| p.color_space == DataColorSpace::Cmyk)?;
    let options = DecoderOptions::default().set_strict_mode(false).jpeg_set_out_colorspace(ColorSpace::CMYK);
    let mut decoder = zune_jpeg::JpegDecoder::new_with_options(ZCursor::new(bytes), options);
    let mut cmyk = decoder.decode().ok()?;
    let (width, height) = decoder.dimensions()?;
    // JPEG stores CMYK the Adobe way: 255 means no ink. Profiles expect 255 to mean full ink.
    cmyk.iter_mut().for_each(|v| *v = 255 - *v);
    let mut out = RgbImage::new(width as u32, height as u32);
    // moxcms takes four-channel CMYK as `Layout::Rgba`.
    profile
        .create_transform_8bit(Layout::Rgba, &ColorProfile::new_srgb(), Layout::Rgb, TransformOptions::default())
        .and_then(|t| t.transform(&cmyk, &mut out))
        .ok()?;
    Some(out)
}

/// The formats the app opens, by the name shown to the user.
fn format_name(format: ImageFormat) -> Option<&'static str> {
    Some(match format {
        ImageFormat::Jpeg => "JPEG",
        ImageFormat::Png => "PNG",
        ImageFormat::WebP => "WebP",
        ImageFormat::Gif => "GIF",
        ImageFormat::Bmp => "BMP",
        ImageFormat::Tiff => "TIFF",
        _ => return None,
    })
}

fn format_of_extension(ext: &str) -> Option<ImageFormat> {
    match ext.to_ascii_lowercase().as_str() {
        "jpe" => Some(ImageFormat::Jpeg),
        other => ImageFormat::from_extension(other),
    }
}

fn not_an_image(name: &str) -> String {
    format!("{name} isn't an image this app can open (JPEG, PNG, WebP, GIF, BMP or TIFF).")
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::codecs::gif::GifEncoder;
    use image::codecs::jpeg::JpegEncoder;
    use image::codecs::png::PngEncoder;
    use image::{Frame, ImageEncoder, Rgb, Rgba};
    use std::path::PathBuf;

    fn encode(img: &DynamicImage, format: ImageFormat) -> Vec<u8> {
        let mut out = Cursor::new(Vec::new());
        img.write_to(&mut out, format).unwrap();
        out.into_inner()
    }

    fn red(w: u32, h: u32) -> DynamicImage {
        DynamicImage::ImageRgb8(RgbImage::from_pixel(w, h, Rgb([255, 0, 0])))
    }

    fn pixel(img: &Image, x: u32, y: u32) -> [u8; 4] {
        let i = ((y * img.width + x) * 4) as usize;
        img.rgba[i..i + 4].try_into().unwrap()
    }

    fn near(a: [u8; 4], b: [u8; 4], tolerance: u8) -> bool {
        a.iter().zip(b).all(|(a, b)| a.abs_diff(b) <= tolerance)
    }

    #[test]
    fn opens_every_format_by_its_contents() {
        for (format, ext) in [
            (ImageFormat::Jpeg, "jpg"),
            (ImageFormat::Png, "png"),
            (ImageFormat::WebP, "webp"),
            (ImageFormat::Gif, "gif"),
            (ImageFormat::Bmp, "bmp"),
            (ImageFormat::Tiff, "tiff"),
        ] {
            let got = decode("a", Some(ext), &encode(&red(9, 5), format)).unwrap();
            assert_eq!((got.frames.len(), got.frames[0].width, got.frames[0].height), (1, 9, 5), "{ext}");
            assert!(near(pixel(&got.frames[0], 4, 2), [255, 0, 0, 255], 3), "{ext}");
            assert!(got.notes.is_empty(), "{ext}: {:?}", got.notes);
        }
    }

    #[test]
    fn wrong_extension_gets_a_note() {
        let webp = encode(&red(4, 4), ImageFormat::WebP);
        assert_eq!(decode("cat.png", Some("png"), &webp).unwrap().notes, ["cat.png is really a WebP file. Opened anyway."]);
        let jpeg = encode(&red(4, 4), ImageFormat::Jpeg);
        for ext in ["jpg", "JPEG", "jfif", "jpe"] {
            assert!(decode("cat", Some(ext), &jpeg).unwrap().notes.is_empty(), "{ext}");
        }
        assert!(decode("Pasted image", None, &jpeg).unwrap().notes.is_empty());
    }

    #[test]
    fn size_limit_is_5120_a_side() {
        assert!(decode("a", None, &encode(&red(5120, 1), ImageFormat::Png)).is_ok());
        let err = decode("big.png", None, &encode(&red(1, 5121), ImageFormat::Png)).unwrap_err();
        assert_eq!(err, "big.png is too large (1×5121 px). Shrink it to 5120 px or less on each side, then open it again.");
    }

    #[test]
    fn not_an_image_and_damaged_files_are_errors() {
        assert!(decode("notes.png", Some("png"), b"hello there, not an image").unwrap_err().starts_with("notes.png isn't an image"));
        let png = encode(&red(50, 50), ImageFormat::Png);
        assert!(decode("cut.png", Some("png"), &png[..60]).unwrap_err().starts_with("Can't open cut.png"));
    }

    #[test]
    fn exif_orientation_is_applied() {
        // Orientation 6: shown turned 90° clockwise, so the left half ends up on top.
        let sideways = RgbImage::from_fn(40, 20, |x, _| if x < 20 { Rgb([255, 0, 0]) } else { Rgb([0, 0, 255]) });
        let exif = [b"MM\0\x2a\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0".as_slice()].concat();
        let mut bytes = Vec::new();
        let mut encoder = PngEncoder::new(&mut bytes);
        encoder.set_exif_metadata(exif).unwrap();
        encoder.write_image(&sideways, 40, 20, ExtendedColorType::Rgb8).unwrap();
        let img = decode("a", None, &bytes).unwrap().frames.remove(0);
        assert_eq!((img.width, img.height), (20, 40));
        assert_eq!(pixel(&img, 10, 5), [255, 0, 0, 255]);
        assert_eq!(pixel(&img, 10, 35), [0, 0, 255, 255]);
    }

    fn png_with_profile(img: &DynamicImage, profile: ColorProfile) -> Vec<u8> {
        let mut bytes = Vec::new();
        let mut encoder = PngEncoder::new(&mut bytes);
        encoder.set_icc_profile(profile.encode().unwrap()).unwrap();
        encoder.write_image(img.as_bytes(), img.width(), img.height(), img.color().into()).unwrap();
        bytes
    }

    #[test]
    fn display_p3_converts_to_srgb_and_keeps_alpha() {
        // sRGB (200, 100, 50) written as Display P3 is about (187, 106, 62).
        let p3 = DynamicImage::ImageRgba8(RgbaImage::from_pixel(4, 4, Rgba([187, 106, 62, 90])));
        let img = decode("a", None, &png_with_profile(&p3, ColorProfile::new_display_p3())).unwrap().frames.remove(0);
        assert!(near(pixel(&img, 1, 1), [200, 100, 50, 90], 3), "{:?}", pixel(&img, 1, 1));
    }

    #[test]
    fn srgb_profile_changes_nothing_visible() {
        let gradient = DynamicImage::ImageRgb8(RgbImage::from_fn(256, 3, |x, y| Rgb([x as u8, 255 - x as u8, (y * 100) as u8])));
        let tagged = decode("a", None, &png_with_profile(&gradient, ColorProfile::new_srgb())).unwrap().frames.remove(0);
        let plain = decode("a", None, &encode(&gradient, ImageFormat::Png)).unwrap().frames.remove(0);
        let worst = tagged.rgba.iter().zip(plain.rgba.iter()).map(|(a, b)| a.abs_diff(*b)).max().unwrap();
        assert!(worst <= 1, "off by {worst}");
    }

    #[test]
    fn gray_profile_converts_to_gray() {
        let gray = DynamicImage::ImageLuma8(image::GrayImage::from_pixel(4, 4, image::Luma([128])));
        let img = decode("a", None, &png_with_profile(&gray, ColorProfile::new_gray_with_gamma(1.0))).unwrap().frames.remove(0);
        let [r, g, b, a] = pixel(&img, 0, 0);
        assert!(r == g && g == b && a == 255, "{r} {g} {b} {a}");
        assert!(r > 180, "linear mid-grey is light in sRGB, got {r}");
    }

    #[test]
    fn broken_profile_counts_as_srgb() {
        let mut bytes = Vec::new();
        let mut encoder = JpegEncoder::new_with_quality(&mut bytes, 95);
        encoder.set_icc_profile(b"not a profile".to_vec()).unwrap();
        encoder.encode_image(&red(8, 8)).unwrap();
        assert!(near(pixel(&decode("a", None, &bytes).unwrap().frames[0], 4, 4), [255, 0, 0, 255], 3));
    }

    fn gif(frames: u8) -> Vec<u8> {
        let mut bytes = Vec::new();
        let mut encoder = GifEncoder::new(&mut bytes);
        for i in 0..frames {
            encoder.encode_frame(Frame::new(RgbaImage::from_pixel(6, 4, Rgba([i * 60, 0, 0, 255])))).unwrap();
        }
        drop(encoder);
        bytes
    }

    #[test]
    fn animated_gif_gives_every_frame_in_order() {
        let got = decode("a.gif", Some("gif"), &gif(4)).unwrap();
        assert_eq!(got.frames.len(), 4);
        for (i, f) in got.frames.iter().enumerate() {
            assert_eq!((f.width, f.height), (6, 4));
            assert!(near(pixel(f, 2, 2), [i as u8 * 60, 0, 0, 255], 8), "frame {i}: {:?}", pixel(f, 2, 2));
        }
    }

    #[test]
    fn long_animation_is_cut_with_a_note() {
        let bytes = gif(4);
        let mut notes = Vec::new();
        let frames = GifDecoder::new(Cursor::new(&bytes)).unwrap().into_frames();
        let got = collect_frames(frames, 3, "a", &mut notes, |img| finish(DynamicImage::ImageRgba8(img), None, Orientation::NoTransforms)).unwrap();
        assert_eq!(got.len(), 3);
        assert_eq!(notes, ["Long animation: only the first 3 frames were loaded."]);
    }

    // The test set is gitignored and local to the user's Mac, so these skip where it is missing.

    fn test_set(file: &str) -> Option<PathBuf> {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.scratch/sticker-editor/test-set").join(file);
        if !path.exists() {
            eprintln!("skipped: no {file}");
            return None;
        }
        Some(path)
    }

    fn import(path: &Path) -> Result<Imported, String> {
        let name = path.file_name().unwrap().to_string_lossy();
        decode(&name, path.extension().and_then(|e| e.to_str()), &read_file(path, &name)?)
    }

    fn mean_difference(a: &Image, b: &Image) -> f64 {
        assert_eq!((a.width, a.height), (b.width, b.height));
        a.rgba.iter().zip(b.rgba.iter()).map(|(a, b)| a.abs_diff(*b) as f64).sum::<f64>() / a.rgba.len() as f64
    }

    #[test]
    fn test_set_opens_as_expected() {
        for (file, size, frames, note) in [
            ("ClipDown.App_472184760_18478045141047256_2942335858117885437_n.jpg", (1080, 1071), 1, None),
            ("photo_2025-01-27_22-57-38.jpg", (1039, 1280), 1, None),
            ("photo_2025-06-11_18-34-50 (2).jpg", (1080, 1080), 1, None),
            ("photo_2026-06-04_16-53-41.jpg", (1024, 1280), 1, None),
            ("derived/tiny-40px.png", (40, 40), 1, None),
            ("derived/very-wide-1039x140.jpg", (1039, 140), 1, None),
            ("derived/very-tall-120x1280.jpg", (120, 1280), 1, None),
            ("derived/transparent-edges.png", (1320, 1311), 1, None),
            ("derived/white-border.jpg", (1339, 1580), 1, None),
            ("derived/cartoon.jfif", (1080, 1071), 1, None),
            ("derived/exif-orientation-6.jpg", (1024, 1280), 1, None),
            ("derived/cmyk.jpg", (1024, 1280), 1, Some(CMYK_NOTE)),
            ("derived/cmyk-fogra39.jpg", (1024, 1280), 1, Some(CMYK_NOTE)),
            ("derived/display-p3.png", (1024, 1280), 1, None),
            ("derived/animated.gif", (540, 280), 6, None),
            ("derived/animated.webp", (540, 280), 6, None),
        ] {
            let Some(path) = test_set(file) else { continue };
            let got = import(&path).unwrap();
            assert_eq!((got.frames[0].width, got.frames[0].height), size, "{file}");
            assert_eq!(got.frames.len(), frames, "{file}");
            assert_eq!(got.notes.first().map(String::as_str), note, "{file}");
        }
        if let Some(path) = test_set("derived/huge-5600x7000.jpg") {
            assert!(import(&path).unwrap_err().contains("too large (5600×7000 px)"));
        }
    }

    /// All made from the same meme, so each must come back looking like it.
    #[test]
    fn test_set_colours_match_the_original() {
        let Some(original) = test_set("photo_2026-06-04_16-53-41.jpg") else { return };
        let original = import(&original).unwrap().frames.remove(0);
        for (file, limit) in [
            ("derived/exif-orientation-6.jpg", 2.0),
            ("derived/display-p3.png", 1.0),
            ("derived/cmyk.jpg", 2.0),
            // FOGRA39 can't hold every sRGB colour, so this one is allowed a little more.
            ("derived/cmyk-fogra39.jpg", 6.0),
        ] {
            let Some(path) = test_set(file) else { continue };
            let off = mean_difference(&import(&path).unwrap().frames[0], &original);
            eprintln!("{file}: mean difference {off:.2}");
            assert!(off < limit, "{file}: mean difference {off:.2}");
        }
    }
}
