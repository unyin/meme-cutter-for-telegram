# /// script
# dependencies = ["pillow", "numpy", "scipy"]
# ///
import sys, numpy as np
from PIL import Image, ImageFilter, ImageDraw
from scipy import ndimage
S = sys.argv[1]
cut = Image.open(f"{S}/cut.png").convert("RGBA")
bb = cut.getchannel("A").getbbox(); cut = cut.crop(bb)
cut.thumbnail((440, 440), Image.LANCZOS)
W = 512
def sticker(outline, shadow):
    a = np.array(cut.getchannel("A")).astype(float)/255
    pad = 36
    A = np.pad(a, pad)
    base = Image.new("RGBA", (A.shape[1], A.shape[0]), (0,0,0,0))
    if outline:
        d = ndimage.distance_transform_edt(A < 0.5)
        oa = np.clip(outline + 1 - d, 0, 1)
        o = Image.fromarray((oa*255).astype(np.uint8))
        if shadow:
            sh = o.filter(ImageFilter.GaussianBlur(6))
            sh = Image.fromarray((np.array(sh)*0.55).astype(np.uint8))
            layer = Image.new("RGBA", base.size, (0,0,0,0)); layer.putalpha(sh)
            base.alpha_composite(layer, (5, 7)) if False else base.paste(Image.composite(layer, base, sh).crop((0,0,base.width-5,base.height-7)), (5,7))
        white = Image.new("RGBA", base.size, (255,255,255,255)); white.putalpha(o)
        base.alpha_composite(white)
    elif shadow:
        pass
    base.alpha_composite(cut, (pad, pad))
    return base
def tile(bg, st):
    t = Image.new("RGBA", (W, W), bg); t.alpha_composite(st, ((W-st.width)//2, (W-st.height)//2)); return t
rows = [("none", 0, False), ("outline", 8, False), ("outline+shadow", 8, True)]
bgs = [(14,22,33,255), (209,224,190,255)]  # approx. Telegram dark chat and light default wallpaper
out = Image.new("RGBA", (W*3+40, W*2+90), (40,40,40,255))
dr = ImageDraw.Draw(out)
for i,(name,ol,sh) in enumerate(rows):
    st = sticker(ol, sh)
    st.thumbnail((W, W))
    for j,bg in enumerate(bgs):
        out.paste(tile(bg, st), (10+i*(W+10), 40+j*(W+10)))
    dr.text((10+i*(W+10)+10, 12), name, fill="white")
out.convert("RGB").save(f"{S}/shadow-compare.png")
