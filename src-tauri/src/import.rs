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
use tiff::decoder::DecodingResult;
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
            if decoder.has_animation() {
                let frames = animation(decoder, name, &mut notes)?;
                if is_webp_cut_short(bytes) {
                    note_cut_short(name, frames.len(), &mut notes);
                }
                frames
            } else {
                vec![still(decoder, bytes, format, name, &mut notes)?]
            }
        }
        _ => {
            let decoder = ImageReader::with_format(Cursor::new(bytes), format).into_decoder().map_err(cant)?;
            vec![still(decoder, bytes, format, name, &mut notes)?]
        }
    };
    Ok(Imported { frames, notes })
}

/// What `finish` needs from the file besides its pixels.
struct Header {
    icc: Option<Vec<u8>>,
    orientation: Orientation,
}

/// Also refuses an image over the size limit, before any pixel is decoded.
fn read_header(decoder: &mut impl ImageDecoder, name: &str) -> Result<Header, String> {
    let (w, h) = decoder.dimensions();
    if w > MAX_SIDE || h > MAX_SIDE {
        return Err(format!("{name} is too large ({w}×{h} px). Shrink it to {MAX_SIDE} px or less on each side, then open it again."));
    }
    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let icc = decoder.icc_profile().ok().flatten();
    Ok(Header { icc, orientation })
}

fn still(mut decoder: impl ImageDecoder, bytes: &[u8], format: ImageFormat, name: &str, notes: &mut Vec<String>) -> Result<Image, String> {
    let mut header = read_header(&mut decoder, name)?;
    if format == ImageFormat::Tiff {
        header.icc = tiff_icc_profile(bytes);
    }
    let jpeg_cmyk = format == ImageFormat::Jpeg && is_cmyk_jpeg(bytes);
    let cmyk = jpeg_cmyk || matches!(decoder.original_color_type(), ExtendedColorType::Cmyk8 | ExtendedColorType::Cmyk16);
    if cmyk {
        notes.push(CMYK_NOTE.into());
    }
    let profiled = header.icc.as_deref().filter(|_| cmyk).and_then(|icc| match format {
        ImageFormat::Jpeg => cmyk_with_profile(icc, || jpeg_cmyk_samples(bytes)),
        ImageFormat::Tiff => cmyk_with_profile(icc, || tiff_cmyk_samples(bytes)),
        _ => None,
    });
    let decoded = match profiled {
        Some(rgb) => DynamicImage::ImageRgb8(rgb),
        // Includes CMYK with no usable profile: the `image` crate's simple formula.
        None => DynamicImage::from_decoder(decoder).map_err(|e| format!("Can't open {name}: {e}"))?,
    };
    Ok(finish(decoded, &header))
}

fn animation<'a>(mut decoder: impl ImageDecoder + AnimationDecoder<'a>, name: &str, notes: &mut Vec<String>) -> Result<Vec<Image>, String> {
    let header = read_header(&mut decoder, name)?;
    let (width, height) = decoder.dimensions();
    let max_frames = (MAX_ANIMATION_BYTES / (width as usize * height as usize * 4).max(1)).max(1);
    collect_frames(decoder.into_frames(), max_frames, name, notes, |img| finish(DynamicImage::ImageRgba8(img), &header))
}

/// A file cut short keeps the frames read so far, with a note; with none at all it is an error.
/// A complete GIF that only lacks its end marker gets the note too: the two can't be told apart.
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
            Err(_) => {
                note_cut_short(name, out.len(), notes);
                break;
            }
        }
    }
    if out.is_empty() { Err(format!("Can't open {name}: it has no frames")) } else { Ok(out) }
}

/// Adds the note once, however many ways the damage shows.
fn note_cut_short(name: &str, read: usize, notes: &mut Vec<String>) {
    let frames = if read == 1 { "frame" } else { "frames" };
    let note = format!("{name} looks cut short: only {read} {frames} could be read.");
    if !notes.contains(&note) {
        notes.push(note);
    }
}

/// Cut between two frames, an animated WebP only shows it by being shorter than its RIFF header says.
/// One byte of leeway, for a writer that leaves off the last padding byte.
fn is_webp_cut_short(bytes: &[u8]) -> bool {
    bytes.get(4..8).and_then(|size| size.try_into().ok()).is_some_and(|size| u64::from(u32::from_le_bytes(size)) + 8 > bytes.len() as u64 + 1)
}

/// sRGB, then upright (spec 4.3).
fn finish(decoded: DynamicImage, header: &Header) -> Image {
    let mut upright = DynamicImage::ImageRgba8(to_srgb(decoded, header.icc.as_deref()));
    upright.apply_orientation(header.orientation);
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

/// Raw CMYK, four bytes a pixel, 255 meaning full ink (which is what profiles expect).
struct Cmyk {
    samples: Vec<u8>,
    width: u32,
    height: u32,
}

/// The `image` crate ignores embedded CMYK profiles, so this path converts with moxcms itself (spec 4.3).
/// `None` when the profile or the pixels can't be used; the caller falls back to the simple formula.
fn cmyk_with_profile(icc: &[u8], decode: impl FnOnce() -> Option<Cmyk>) -> Option<RgbImage> {
    let profile = ColorProfile::new_from_slice(icc).ok().filter(|p| p.color_space == DataColorSpace::Cmyk)?;
    let Cmyk { samples, width, height } = decode()?;
    if samples.len() != width as usize * height as usize * 4 {
        return None;
    }
    let mut out = RgbImage::new(width, height);
    // moxcms takes four-channel CMYK as `Layout::Rgba`.
    profile
        .create_transform_8bit(Layout::Rgba, &ColorProfile::new_srgb(), Layout::Rgb, TransformOptions::default())
        .and_then(|t| t.transform(&samples, &mut out))
        .ok()?;
    Some(out)
}

fn jpeg_cmyk_samples(bytes: &[u8]) -> Option<Cmyk> {
    let options = DecoderOptions::default().set_strict_mode(false).jpeg_set_out_colorspace(ColorSpace::CMYK);
    let mut decoder = zune_jpeg::JpegDecoder::new_with_options(ZCursor::new(bytes), options);
    let mut samples = decoder.decode().ok()?;
    let (width, height) = decoder.dimensions()?;
    // JPEG stores CMYK the Adobe way: 255 means no ink.
    samples.iter_mut().for_each(|v| *v = 255 - *v);
    Some(Cmyk { samples, width: width as u32, height: height as u32 })
}

/// `image` caps a TIFF's tag sizes by the size of its pixels, so a small picture would lose its profile.
fn tiff_icc_profile(bytes: &[u8]) -> Option<Vec<u8>> {
    tiff::decoder::Decoder::new(Cursor::new(bytes)).ok()?.get_tag_u8_vec(tiff::tags::Tag::IccProfile).ok()
}

/// TIFF stores 255 as full ink already. A planar file gives one plane only, which the length check in
/// `cmyk_with_profile` refuses; `image` can't decode it either, so it does not open.
fn tiff_cmyk_samples(bytes: &[u8]) -> Option<Cmyk> {
    // tiff's own limits refuse a strip over 128 MiB. This is the largest image allowed, at 16 bits, in one strip.
    let mut limits = tiff::decoder::Limits::default();
    limits.decoding_buffer_size = MAX_SIDE as usize * MAX_SIDE as usize * 8;
    limits.intermediate_buffer_size = limits.decoding_buffer_size;
    let mut decoder = tiff::decoder::Decoder::new(Cursor::new(bytes)).ok()?.with_limits(limits);
    let (width, height) = decoder.dimensions().ok()?;
    let samples = match decoder.read_image().ok()? {
        DecodingResult::U8(samples) => samples,
        DecodingResult::U16(samples) => samples.iter().map(|&v| ((u32::from(v) + 128) / 257) as u8).collect(),
        _ => return None,
    };
    Some(Cmyk { samples, width, height })
}

/// The formats the app opens, by the name shown to the user.
// The list in `not_an_image` and the `image` features in Cargo.toml must match this one.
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
pub(crate) mod tests {
    use super::*;
    use image::codecs::gif::GifEncoder;
    use image::codecs::jpeg::JpegEncoder;
    use image::codecs::png::PngEncoder;
    use tiff::encoder::colortype::{CMYK8, CMYK16};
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

    fn chunk(id: &[u8; 4], data: &[u8]) -> Vec<u8> {
        [id.as_slice(), &(data.len() as u32).to_le_bytes(), data, &[0][..data.len() & 1]].concat()
    }

    /// An animated 6 × 4 WebP, one `ANMF` chunk around each frame's image chunks.
    fn animated_webp(frames: impl Iterator<Item = Vec<u8>>) -> Vec<u8> {
        let mut body = b"WEBP".to_vec();
        // Animated, 6 × 4: the sizes are stored minus one.
        body.extend(chunk(b"VP8X", &[2, 0, 0, 0, 5, 0, 0, 3, 0, 0]));
        body.extend(chunk(b"ANIM", &[0; 6]));
        for image in frames {
            // Position, size, 100 ms, flags.
            let header = [0, 0, 0, 0, 0, 0, 5, 0, 0, 3, 0, 0, 100, 0, 0, 0];
            body.extend(chunk(b"ANMF", &[header.as_slice(), &image].concat()));
        }
        chunk(b"RIFF", &body)
    }

    /// `image` can't write an animated WebP, so this wraps still lossless frames in the container.
    pub(crate) fn webp(frames: u8) -> Vec<u8> {
        animated_webp((0..frames).map(|i| {
            let still = encode(&DynamicImage::ImageRgba8(RgbaImage::from_pixel(6, 4, Rgba([i * 60, 0, 0, 255]))), ImageFormat::WebP);
            still[12..].to_vec()
        }))
    }

    /// A lossy 16 × 16 image in a frame that says 6 × 4, with alpha: image-webp 0.2.5 indexes out of bounds.
    pub(crate) fn webp_that_panics() -> Vec<u8> {
        let lossy_16x16 = [
            112, 1, 0, 157, 1, 42, 16, 0, 16, 0, 15, 192, 254, 37, 160, 2, 116, 1, 64, 0, 0, 254, 215, 148, 228, 253, 47, 122, 215, 159, 185, 26, 88, 0,
        ];
        // The alpha plane, uncompressed and unfiltered: one info byte and 6 × 4 values.
        animated_webp([[chunk(b"ALPH", &[0; 25]), chunk(b"VP8 ", &lossy_16x16)].concat()].into_iter())
    }

    #[test]
    fn animated_webp_cut_short_gets_one_note() {
        let whole = webp(4);
        let got = decode("a.webp", Some("webp"), &whole).unwrap();
        assert_eq!((got.frames.len(), got.notes.len()), (4, 0));
        // A frame's end is where the file of that many frames ends.
        for (cut, kept) in [
            (webp(2).len(), 2),       // between frames
            (webp(2).len() + 4, 2),   // inside the next chunk's header
            (webp(3).len() - 4, 2),   // inside a frame, which then fails to decode
        ] {
            let got = decode("a.webp", Some("webp"), &whole[..cut]).unwrap();
            assert_eq!(got.frames.len(), kept, "cut at {cut}");
            let note = format!("a.webp looks cut short: only {kept} frames could be read.");
            assert_eq!(got.notes, [note], "cut at {cut}");
        }
    }

    #[test]
    fn long_animation_is_cut_with_a_note() {
        let bytes = gif(4);
        let mut notes = Vec::new();
        let frames = GifDecoder::new(Cursor::new(&bytes)).unwrap().into_frames();
        let got = collect_frames(frames, 3, "a", &mut notes, |img| finish(DynamicImage::ImageRgba8(img), &Header { icc: None, orientation: Orientation::NoTransforms })).unwrap();
        assert_eq!(got.len(), 3);
        assert_eq!(notes, ["Long animation: only the first 3 frames were loaded."]);
    }

    #[test]
    fn truncated_animation_keeps_the_frames_before_the_damage_and_says_so() {
        let whole = gif(4);
        // Cut a few bytes into the frame after the last whole one.
        for (kept, note) in [
            (1, "a.gif looks cut short: only 1 frame could be read."),
            (2, "a.gif looks cut short: only 2 frames could be read."),
        ] {
            let got = decode("a.gif", Some("gif"), &whole[..gif(kept).len() + 8]).unwrap();
            assert_eq!(got.frames.len(), kept as usize);
            assert_eq!(got.notes, [note]);
        }
    }

    fn cmyk_tiff<C>(pixel: [C::Inner; 4], orientation: u16, icc: Option<&[u8]>) -> Vec<u8>
    where
        C: tiff::encoder::colortype::ColorType,
        C::Inner: Copy,
        [C::Inner]: tiff::encoder::TiffValue,
    {
        let mut out = Cursor::new(Vec::new());
        let mut encoder = tiff::encoder::TiffEncoder::new(&mut out).unwrap();
        let mut image = encoder.new_image::<C>(6, 4).unwrap();
        image.encoder().write_tag(tiff::tags::Tag::Orientation, orientation).unwrap();
        if let Some(icc) = icc {
            image.encoder().write_tag(tiff::tags::Tag::IccProfile, icc).unwrap();
        }
        image.write_data(&pixel.repeat(6 * 4)).unwrap();
        out.into_inner()
    }

    #[test]
    fn cmyk_tiff_without_a_cmyk_profile_uses_the_simple_formula() {
        let cyan = [255, 0, 0, 0];
        let not_cmyk = ColorProfile::new_srgb().encode().unwrap();
        for icc in [None, Some(not_cmyk.as_slice()), Some(b"not a profile".as_slice())] {
            let got = decode("a.tif", Some("tif"), &cmyk_tiff::<CMYK8>(cyan, 1, icc)).unwrap();
            assert_eq!(pixel(&got.frames[0], 2, 2), [0, 255, 255, 255]);
            assert_eq!(got.notes, [CMYK_NOTE]);
        }
    }

    // The test set is gitignored and local to the user's Mac, so these skip where it is missing.

    /// Every image in it that opens.
    pub(crate) const TEST_SET_IMAGES: [&str; 17] = [
        "ClipDown.App_472184760_18478045141047256_2942335858117885437_n.jpg",
        "photo_2025-01-27_22-57-38.jpg",
        "photo_2025-06-11_18-34-50 (2).jpg",
        "photo_2026-06-04_16-53-41.jpg",
        "derived/tiny-40px.png",
        "derived/very-wide-1039x140.jpg",
        "derived/very-tall-120x1280.jpg",
        "derived/transparent-edges.png",
        "derived/white-border.jpg",
        "derived/cartoon.jfif",
        "derived/exif-orientation-6.jpg",
        "derived/cmyk.jpg",
        "derived/cmyk-fogra39.jpg",
        "derived/cmyk-fogra39.tiff",
        "derived/display-p3.png",
        "derived/animated.gif",
        "derived/animated.webp",
    ];

    pub(crate) fn test_set(file: &str) -> Option<PathBuf> {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.scratch/sticker-editor/test-set").join(file);
        if !path.exists() {
            eprintln!("skipped: no {file}");
            return None;
        }
        Some(path)
    }

    pub(crate) fn import(path: &Path) -> Result<Imported, String> {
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
            ("derived/cmyk-fogra39.tiff", (1024, 1280), 1, Some(CMYK_NOTE)),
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
            ("derived/cmyk-fogra39.tiff", 6.0),
        ] {
            let Some(path) = test_set(file) else { continue };
            let off = mean_difference(&import(&path).unwrap().frames[0], &original);
            eprintln!("{file}: mean difference {off:.2}");
            assert!(off < limit, "{file}: mean difference {off:.2}");
        }
    }

    /// The same ink values and profile, so only the JPEG's compression sets them apart.
    #[test]
    fn test_set_cmyk_tiff_matches_the_cmyk_jpeg() {
        let (Some(tiff), Some(jpeg)) = (test_set("derived/cmyk-fogra39.tiff"), test_set("derived/cmyk-fogra39.jpg")) else { return };
        let off = mean_difference(&import(&tiff).unwrap().frames[0], &import(&jpeg).unwrap().frames[0]);
        eprintln!("cmyk-fogra39 tiff vs jpg: mean difference {off:.2}");
        assert!(off < 2.0, "mean difference {off:.2}");
    }

    #[test]
    fn test_set_profile_is_used_for_16_bit_and_turned_cmyk_tiffs() {
        let Some(path) = test_set("profiles/FOGRA39L_coated.icc") else { return };
        let icc = std::fs::read(path).unwrap();
        let open = |bytes: Vec<u8>| decode("a.tif", None, &bytes).unwrap().frames.remove(0);
        let ink: [u8; 4] = [255, 0, 0, 0];
        let eight = open(cmyk_tiff::<CMYK8>(ink, 1, Some(&icc)));
        // Tiny, and so smaller than its profile. FOGRA39's cyan ink is nowhere near the simple formula's (0, 255, 255).
        assert!(!near(pixel(&eight, 2, 2), [0, 255, 255, 255], 30), "{:?}", pixel(&eight, 2, 2));
        let sixteen = open(cmyk_tiff::<CMYK16>(ink.map(|v| u16::from(v) * 257), 1, Some(&icc)));
        assert_eq!(sixteen.rgba, eight.rgba);
        let turned = open(cmyk_tiff::<CMYK8>(ink, 6, Some(&icc)));
        assert_eq!((turned.width, turned.height), (4, 6));
    }
}
