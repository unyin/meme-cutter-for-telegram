"""Icon samples: a white sticker being cut from white paper, seen at a 3/4 angle."""
import math, sys, os

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)

# ---- camera -------------------------------------------------------------
R = math.radians(59)          # turn of the paper; puts the free corner at NNW
K = 0.66                      # vertical squash of the flat paper (view from about 37 deg up)
CZ = math.sqrt(1 - K * K)     # how much height shows on screen
CX, CY = 470, 548             # where the paper's centre lands


def proj(x, y, z=0.0):
    xr = x * math.cos(R) - y * math.sin(R)
    yr = x * math.sin(R) + y * math.cos(R)
    return (CX + xr, CY - (K * yr + CZ * z))


def d(points, close=True):
    s = "M" + " L".join(f"{x:.1f} {y:.1f}" for x, y in points)
    return s + ("Z" if close else "")


# ---- shapes in the paper's own plane (y up) -----------------------------
H_PAPER = 272                 # half side of the sheet
H = 226                       # half side of the sticker
RR = 46                       # sticker corner radius


def rounded_outline(h, rr, n=24):
    """Clockwise from the left corner's middle: top edge, top corner, right edge..."""
    arcs = [  # centre, from angle, to angle (clockwise = decreasing)
        ((-h + rr, h - rr), 135, 90),
        ((h - rr, h - rr), 90, 0),
        ((h - rr, -h + rr), 0, -90),
        ((-h + rr, -h + rr), -90, -180),
        ((-h + rr, h - rr), 180, 135),
    ]
    pts = []
    for (cx, cy), a0, a1 in arcs:
        for j in range(n + 1):
            a = math.radians(a0 + (a1 - a0) * j / n)
            pts.append((cx + rr * math.cos(a), cy + rr * math.sin(a)))
    return pts


OUTLINE = rounded_outline(H, RR)

# where the knife's tip is: on the right-hand edge (x = H), near the right corner
TIP_Y = -H + RR + float(os.environ.get("TIPBACK", "14"))
cut, rest, passed = [], [], False
for i, p in enumerate(OUTLINE):
    if not passed:
        cut.append(p)
        if p[0] > H - 0.01 and p[1] <= TIP_Y:
            passed = True
            cut[-1] = (H, TIP_Y)
            rest.append((H, TIP_Y))
    else:
        rest.append(p)

# ---- the free corner: lifted a little about a fold line -----------------
DH = (1 / math.sqrt(2), 1 / math.sqrt(2))   # towards the top (free) corner
FOLD = 196                                   # fold line's distance from the centre
BETA = math.radians(14)                      # lift


def clip_beyond(poly, f):
    out = []
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        da = a[0] * DH[0] + a[1] * DH[1] - f
        db = b[0] * DH[0] + b[1] * DH[1] - f
        if da >= 0:
            out.append(a)
        if (da >= 0) != (db >= 0):
            t = da / (da - db)
            out.append((a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])))
    return out


def lift(p):
    t = p[0] * DH[0] + p[1] * DH[1] - FOLD
    if t <= 0:
        return proj(*p)
    bx, by = p[0] - t * DH[0], p[1] - t * DH[1]
    c = t * math.cos(BETA)
    return proj(bx + c * DH[0], by + c * DH[1], t * math.sin(BETA))


flap_flat = clip_beyond(OUTLINE, FOLD)
flap = [lift(p) for p in flap_flat]
paper = [proj(-H_PAPER, H_PAPER), proj(H_PAPER, H_PAPER), proj(H_PAPER, -H_PAPER), proj(-H_PAPER, -H_PAPER)]
THICK = 9
paper_side = [proj(H_PAPER, H_PAPER), proj(H_PAPER, -H_PAPER), proj(-H_PAPER, -H_PAPER), proj(-H_PAPER, H_PAPER)]
cut_screen = [proj(*p) for p in cut]
rest_screen = [proj(*p) for p in rest]
tip = proj(H, TIP_Y)

# the cut edges of the flap, lifted, for its rim
def clip_open(line, f):
    out = []
    for a, b in zip(line, line[1:]):
        da = a[0] * DH[0] + a[1] * DH[1] - f
        db = b[0] * DH[0] + b[1] * DH[1] - f
        if da >= 0:
            out.append(a)
        if (da >= 0) != (db >= 0):
            t = da / (da - db)
            out.append((a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])))
    return out


flap_edge = [lift(p) for p in clip_open(cut, FOLD)]

# ---- knife (local: tip at 0,0, handle up along -y; sharp edge on +x) ----
KNIFE_ANGLE = float(os.environ.get("KANGLE", "36"))   # degrees from vertical, leaning right
BLADE = "M0 0L0 -150L44 -150L44 -104Z"
BEVEL_W = 10   # the ground sharp edge: a band parallel to the angled edge
_ux, _uy = 44 / math.hypot(44, 104), -104 / math.hypot(44, 104)
_nx, _ny = -(-_uy), -_ux          # inward normal
_ox, _oy = BEVEL_W * _nx, BEVEL_W * _ny
_t0 = -_ox / _ux                  # inner line meets the spine (x = 0)
_t1 = (44 - _ox) / _ux            # inner line meets the back (x = 44)
BEVEL = f"M0 0L44 -104L44 {_oy + _t1 * _uy:.1f}L0 {_oy + _t0 * _uy:.1f}Z"
COLLAR = "M-8 -150H52V-200H-8Z"
HANDLE = "M-2 -200H46V-760H-2Z"

BLUE = "#2AABEE"
WHITE = "#FFFFFF"
OFF = "#EEF3F7"       # slightly off-white
OFF2 = "#E2EBF2"      # off-white for shadows
ZOOM = float(os.environ.get("ZOOM", "1.2"))
TX = float(os.environ.get("TX", "499"))
KSCALE = float(os.environ.get("KSCALE", "1"))
TAG = os.environ.get("TAG", "")


def svg(flat, dashed):
    defs = f"""
  <defs>
    <clipPath id="clip"><rect x="100" y="100" width="824" height="824" rx="185"/></clipPath>
    <linearGradient id="paper" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{WHITE}"/><stop offset="1" stop-color="{OFF}"/></linearGradient>
    <linearGradient id="flap" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="{OFF}"/><stop offset="1" stop-color="{WHITE}"/></linearGradient>
    <linearGradient id="steel" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="{WHITE}"/><stop offset="1" stop-color="{OFF}"/></linearGradient>
    <filter id="soft4" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="5"/></filter>
  </defs>"""
    o = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">', defs,
         f'<rect x="100" y="100" width="824" height="824" rx="185" fill="{WHITE if flat else "url(#paper)"}"/>',
         '<g clip-path="url(#clip)">', f'<g transform="translate({TX} 530) scale({ZOOM}) translate(-470 -535)">']

    # the gap the cut leaves, and the hole under the free corner
    o.append(f'<path d="{d([proj(*p) for p in flap_flat])}" fill="{BLUE}"/>')
    o.append(f'<path d="{d(cut_screen, False)}" fill="none" stroke="{BLUE}" stroke-width="10" stroke-linejoin="round" stroke-linecap="round"/>')
    if dashed:
        o.append(f'<path d="{d(rest_screen, False)}" fill="none" stroke="{BLUE}" stroke-width="6" stroke-dasharray="20 16" stroke-linecap="round"/>')

    # the free corner, lifted a little
    if flat:
        o.append(f'<path d="{d(flap)}" fill="{OFF2}" transform="translate(-3 -8)"/>')
    else:
        o.append(f'<path d="{d(flap)}" fill="{OFF2}" filter="url(#soft4)" transform="translate(-4 -9)"/>')
    o.append(f'<path d="{d(flap)}" fill="{OFF if flat else "url(#flap)"}"/>')
    o.append(f'<path d="{d(flap_edge, False)}" fill="none" stroke="{BLUE}" stroke-width="6" stroke-linecap="round"/>')

    # knife: blade, collar, handle
    tx, ty = tip
    if flat:
        o.append(f'<g transform="translate({tx + 6:.1f} {ty + 8:.1f}) rotate({KNIFE_ANGLE}) scale({KSCALE})" fill="{OFF2}"><path d="{BLADE}"/><path d="{COLLAR}"/><path d="{HANDLE}"/></g>')
    else:
        o.append(f'<g transform="translate({tx:.1f} {ty:.1f}) rotate({KNIFE_ANGLE + 8}) scale({KSCALE})" fill="{OFF2}" filter="url(#soft4)"><path d="{BLADE}"/><path d="{COLLAR}"/><path d="{HANDLE}"/></g>')
    o.append(f'<g transform="translate({tx:.1f} {ty:.1f}) rotate({KNIFE_ANGLE}) scale({KSCALE})" stroke="{BLUE}" stroke-width="8" stroke-linejoin="round">')
    o.append(f'<path d="{BLADE}" fill="{WHITE if flat else "url(#steel)"}"/>')
    o.append(f'<path d="{BEVEL}" fill="{OFF2}" stroke="none"/>')
    o.append(f'<path d="{BLADE}" fill="none"/>')
    o.append(f'<path d="{COLLAR}" fill="{OFF if flat else "url(#steel)"}"/>')
    o.append(f'<path d="{HANDLE}" fill="{BLUE}"/>')
    o.append('</g>')
    o.append('</g></g></svg>')
    return "\n".join(o)


for flat in (True, False):
    for dashed in (True, False):
        name = f'{TAG}{"flat" if flat else "depth"}-{"dashed" if dashed else "plain"}.svg'
        open(os.path.join(OUT, name), "w").write(svg(flat, dashed))
print("ok")
