# Meme test set (TKT-6)

Source Images that later tickets (TKT-8, TKT-10, TKT-11) test against.

Four real memes picked by the user sit in this folder. Everything in `derived/` is generated from them by `make_test_set.py`:

```sh
uv run make_test_set.py .
```

## Real memes

| File | Case |
|---|---|
| `ClipDown.App_…_n.jpg` | Cartoon, blurry low-resolution upscale, near-white background (1080×1071) |
| `photo_2025-01-27_22-57-38.jpg` | Low-resolution photo meme, dark and noisy (1039×1280) |
| `photo_2025-06-11_18-34-50 (2).jpg` | JPG with a large black border around the content: Trim (1080×1080) |
| `photo_2026-06-04_16-53-41.jpg` | Busy background with text over it: background removal (1024×1280) |
| `manga-cart.png` | Black-and-white manga, girl with a shopping cart and a speech bubble: Remove background leaves the white gap between handle and basket, and drops the bubble outline (512×512, added for MAP-3) |

## Derived

| File | Case |
|---|---|
| `tiny-40px.png` | Very small (40 px): stays at its own size |
| `huge-5600x7000.jpg` | Over the 5120px maximum |
| `very-wide-1039x140.jpg` | Very wide (about 7:1) |
| `very-tall-120x1280.jpg` | Very tall (about 1:11) |
| `transparent-edges.png` | RGBA PNG with 120px fully transparent margins and a soft-edged subject: Trim |
| `white-border.jpg` | JPG with a 150px white border: Trim |
| `cartoon.jfif` | JPEG with a `.jfif` extension |
| `exif-orientation-6.jpg` | Pixels stored sideways with EXIF Orientation 6 (phone photo); must display upright |
| `cmyk.jpg` | CMYK JPEG with no profile |
| `cmyk-fogra39.jpg` | CMYK JPEG with an embedded profile (colord's FOGRA39L, downloaded from Debian's `colord-data` into `profiles/`) |
| `cmyk-fogra39.tiff` | CMYK TIFF (LZW) with the same embedded FOGRA39L profile |
| `display-p3.png` | Pixels converted to Display P3 with the P3 ICC profile embedded |
| `animated.gif` | Animated GIF, 6 frames |
| `animated.webp` | Animated WebP, 6 frames |

## Gaps

- The EXIF case is synthetic (a real meme rotated, tag added), not a real phone photo.
