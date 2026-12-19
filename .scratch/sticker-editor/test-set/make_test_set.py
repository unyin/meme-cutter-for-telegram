# /// script
# dependencies = ["pillow"]
# ///
"""Derive the technical edge cases for TKT-6 from four real memes."""
import io
import sys
from pathlib import Path

from PIL import Image, ImageCms, ImageDraw

d = Path(sys.argv[1])
cartoon = Image.open(d / "ClipDown.App_472184760_18478045141047256_2942335858117885437_n.jpg").convert("RGB")
fog = Image.open(d / "photo_2025-01-27_22-57-38.jpg").convert("RGB")
tweet = Image.open(d / "photo_2025-06-11_18-34-50 (2).jpg").convert("RGB")
busy = Image.open(d / "photo_2026-06-04_16-53-41.jpg").convert("RGB")

out = d / "derived"
out.mkdir(exist_ok=True)

# Size limits
cartoon.resize((40, 40), Image.LANCZOS).save(out / "tiny-40px.png")
busy.resize((5600, 7000), Image.LANCZOS).save(out / "huge-5600x7000.jpg", quality=85)

# Extreme aspect ratios
fog.crop((0, 560, 1039, 700)).save(out / "very-wide-1039x140.jpg", quality=90)
busy.crop((440, 0, 560, 1280)).save(out / "very-tall-120x1280.jpg", quality=90)

# PNG with transparent edges (subject in the middle, 120px clear margin, soft corner)
w, h = cartoon.size
canvas = Image.new("RGBA", (w + 240, h + 240), (0, 0, 0, 0))
mask = Image.new("L", cartoon.size, 0)
ImageDraw.Draw(mask).ellipse((40, 300, w - 40, h + 200), fill=255)
canvas.paste(cartoon, (120, 120), mask)
canvas.save(out / "transparent-edges.png")

# JPG with a thick white border (the tweet meme already has a black one)
bordered = Image.new("RGB", (fog.width + 300, fog.height + 300), "white")
bordered.paste(fog, (150, 150))
bordered.save(out / "white-border.jpg", quality=90)

# .jfif (just a JPEG with that extension)
cartoon.save(out / "cartoon.jfif", format="JPEG", quality=90)

# Phone photo with EXIF rotation: pixels stored sideways, Orientation=6 says rotate 90 CW to display
sideways = busy.transpose(Image.ROTATE_90)
exif = Image.Exif()
exif[0x0112] = 6
exif[0x010F] = "Apple"
exif[0x0110] = "iPhone 16"
sideways.save(out / "exif-orientation-6.jpg", quality=90, exif=exif.tobytes())

# Colour profiles
srgb = ImageCms.createProfile("sRGB")
p3 = ImageCms.getOpenProfile("/System/Library/ColorSync/Profiles/Display P3.icc")
p3_img = ImageCms.profileToProfile(busy, srgb, p3, outputMode="RGB")
p3_img.save(out / "display-p3.png", icc_profile=p3.tobytes())
busy.convert("CMYK").save(out / "cmyk.jpg", quality=90)

# Animated: 6 frames panning across the tweet meme
frames = [tweet.crop((0, 300 + i * 40, 1080, 300 + i * 40 + 560)).resize((540, 280)) for i in range(6)]
frames[0].save(out / "animated.gif", save_all=True, append_images=frames[1:], duration=200, loop=0)
frames[0].save(out / "animated.webp", save_all=True, append_images=frames[1:], duration=200, loop=0, quality=80)

for f in sorted(out.iterdir()):
    with Image.open(f) as im:
        n = getattr(im, "n_frames", 1)
        print(f"{f.name:28} {im.format:5} {im.mode:5} {im.size} frames={n} exif_orient={im.getexif().get(0x0112)} icc={'yes' if im.info.get('icc_profile') else 'no'} {f.stat().st_size//1024}KB")
