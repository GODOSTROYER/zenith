"""Compares each 4K test frame, halved, with its 1080p twin, and reports the sharpness gain. Run after tools/shot.mjs at SCALE=1 and SCALE=2."""
import glob, re, numpy as np
from PIL import Image
for f in sorted(glob.glob('.shots/*@2.png')):
    lo = f.replace('@2.png', '.png')
    a = Image.open(f).convert('RGB'); b = Image.open(lo).convert('RGB')
    half = np.asarray(a.resize(b.size, Image.BOX), float); lo_ = np.asarray(b, float)
    d = np.abs(half - lo_).mean(2)
    up = np.asarray(b.resize(a.size, Image.BICUBIC).convert('L'), float); hi = np.asarray(a.convert('L'), float)
    lap = lambda x: np.abs(4 * x[1:-1, 1:-1] - x[:-2, 1:-1] - x[2:, 1:-1] - x[1:-1, :-2] - x[1:-1, 2:]).mean()
    print(f"{re.sub(r'.*[\/]', '', f):28s} {a.size[0]}x{a.size[1]} mean diff {d.mean():5.2f}  >40: {100*(d>40).mean():5.2f}%  detail vs upscaled {lap(hi)/lap(up):.2f}x")
