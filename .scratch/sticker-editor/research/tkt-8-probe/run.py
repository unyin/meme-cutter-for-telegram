"""Runs the tkt8 probe over the meme test set, one process per call, and records wall time."""
import json, subprocess, sys, time
from pathlib import Path

probe, testset, outdir = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
outdir.mkdir(parents=True, exist_ok=True)
results = []

def run(*args):
    t = time.perf_counter()
    p = subprocess.run([str(probe), *map(str, args)], capture_output=True, text=True)
    wall = round((time.perf_counter() - t) * 1000)
    try:
        r = json.loads(p.stdout.strip().splitlines()[-1])
    except Exception:
        r = {"error": "no json", "stdout": p.stdout[-300:], "stderr": p.stderr[-300:]}
    r.update(cmd=args[0], file=Path(args[1]).name, name=args[3], exit=p.returncode, ms_wall=wall)
    if len(args) > 4:
        r["maxside"] = args[4]
    results.append(r)
    print(json.dumps(r), flush=True)
    return r

def short(p):
    s = p.stem
    return {"ClipDown": "cartoon-meme", "photo_2025-01-27_22-57-38": "dark-photo",
            "photo_2025-06-11_18-34-50 (2)": "black-border", "photo_2026-06-04_16-53-41": "busy-text"}.get(
        next((k for k in ["ClipDown"] if s.startswith(k)), s), s)

files = sorted(p for p in testset.iterdir() if p.suffix.lower() in {".jpg", ".png", ".jfif", ".gif", ".webp"}) + \
        sorted(p for p in (testset / "derived").iterdir())
for f in files:
    n = short(f)
    run("lift", f, outdir, n)
    run("enhance", f, outdir, n)            # native size (fails over 1920)
    run("enhance", f, outdir, f"{n}-256", 256)

# Pipeline order is Enhance > Remove background: lift on the enhanced real memes.
for n in ["cartoon-meme", "dark-photo", "black-border", "busy-text"]:
    run("lift", outdir / f"{n}-sr.png", outdir, f"{n}-sr-then")

# Time curve: Enhance re-run cost by input size, 3 runs each, cartoon and photo.
for f, n in [(files[0], "cartoon-meme"), (files[3], "busy-text")]:
    for side in [64, 128, 256, 512, 1024]:
        for rep in range(3):
            run("enhance", f, outdir / "curve", f"{n}-{side}-r{rep}", side)

(outdir / "results.json").write_text(json.dumps(results, indent=1))
