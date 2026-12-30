# /// script
# dependencies = ["pillow", "numpy", "scipy"]
# ///
import sys, numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
S=sys.argv[1]
src=np.array(Image.open(f"{S}/src.png").convert("RGB")).astype(int)
cut=np.array(Image.open(f"{S}/cut-text.png").convert("RGBA"))
alpha=cut[...,3]
lum=src.mean(axis=2)
def render(a,name):
    c=cut.copy(); c[...,3]=a
    im=Image.fromarray(c); bg=Image.new("RGBA",im.size,(14,22,33,255)); bg.alpha_composite(im); return bg.convert("RGB")
res={}
for tol in (30,60):
    white=(lum>=255-tol)&(alpha>0)
    lab,n=ndimage.label(white)  # 4-connected
    sizes=ndimage.sum(np.ones_like(lab),lab,range(1,n+1))
    # W1: one click in the big gap left of the girl
    seed=lab[330,60]
    a1=alpha.copy(); a1[lab==seed]=0
    # W3: edge-connected: white regions touching transparent pixels
    outside=ndimage.binary_dilation(alpha==0)
    touching=np.unique(lab[outside&white]); touching=touching[touching>0]
    a3=alpha.copy(); a3[np.isin(lab,touching)]=0
    big=(sizes>=150).sum()
    print(f"tol {tol}: seed region {int((lab==seed).sum())} px; white regions >=150px: {big}; edge-connected regions removed: {len(touching)}")
    res[tol]=(render(a1,""),render(a3,""))
out=Image.new("RGB",(512*4+30,512+30),(40,40,40)); d=ImageDraw.Draw(out)
for i,(t,k,lbl) in enumerate([(30,0,"A: one wand click, tol 30"),(60,0,"A: one wand click, tol 60"),(30,1,"B: auto edge clean-up, tol 30"),(60,1,"B: auto edge clean-up, tol 60")]):
    out.paste(res[t][k],(i*522,30)); d.text((i*522+6,8),lbl,fill="white")
d=ImageDraw.Draw(out); 
out.save(f"{S}/wand-compare.png")
