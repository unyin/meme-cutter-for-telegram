# /// script
# dependencies = ["pillow"]
# ///
import sys
from PIL import Image
S=sys.argv[1]
out=Image.new("RGB",(1034,512),(40,40,40))
for i,n in enumerate(["cut","cut-text"]):
    c=Image.open(f"{S}/{n}.png").convert("RGBA")
    bg=Image.new("RGBA",c.size,(14,22,33,255)); bg.alpha_composite(c)
    out.paste(bg.convert("RGB"),(i*522,0))
out.save(f"{S}/both.png")
