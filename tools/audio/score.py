"""Original score for the Zenith film, "Altitude". 120 BPM, 114 s, G-centred, fully synthesised, deterministic.

    python tools/audio/score.py            -> assets/bgm/score.wav
    python tools/audio/score.py --stems D  -> also writes bus stems into directory D

Street level is low, close and sour (sub, brass swells, minor seconds). Altitude is stacked open fifths,
glass mallets and shimmer. Motif: two tones out of register (detuned and late) that slide into unison,
at 11.0, 31.0, 72.0 and 111.0.
"""
import argparse
import functools
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from synth import *  # noqa: E402,F403
from scipy import signal  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
DUR = 114.0
N = ns(DUR)
BEAT, E8, S16 = 0.5, 0.25, 0.125
SKY = [43, 50, 57, 64, 71, 78]          # stacked fifths G D A E B F#: the view from above

IR_HALL = make_ir(3.4, pre=.022, seed=1)
IR_ROOM = make_ir(0.9, pre=.006, seed=2, highdecay=.45)

BUS = {  # gain dB, hall send, room send, sidechain depth
    "drums": (-5.0, .02, .06, 0),
    "top":   (0.5, .10, .16, 0),
    "perc":  (-1.5, .11, .24, 0),
    "bass":  (-8.5, 0, .02, .62),
    "pad":   (-1.5, .24, 0, .50),
    "brass": (-3.0, .22, .04, .30),
    "stab":  (-2.0, .24, .08, .35),
    "pluck": (-1.5, .26, .12, .12),
    "lead":  (-3.0, .42, .05, 0),
    "drone": (-5.5, .26, 0, .25),
    "fx":    (-2.5, .25, .05, 0),
    "hit":   (-6.5, .16, 0, 0),
}


# ============================================================ instruments

@functools.lru_cache(maxsize=1024)
def glass(midi, dur=2.0, cents=0.0):
    """Glassy mallet: a struck bar with a long pure fundamental and a quick bright chime."""
    n = ns(dur)
    t = np.arange(n) / SR
    f = float(mtof(midi)) * 2 ** (cents / 1200)
    x = np.zeros(n)
    for k, a, d in ((1, 1, 1.5 + f / 900), (2.003, .16, 3.2), (3.98, .34, 6.5), (6.02, .07, 10), (9.4, .10, 17)):
        if f * k < 15000:
            x += a * np.exp(-t * d) * np.sin(TAU * f * k * t)
    x += bp(rng_for("glass", midi).standard_normal(n), 2500, 9000) * np.exp(-t * 320) * .12
    x *= np.minimum(1, t / .0012) * (1 + .10 * np.sin(TAU * 4.6 * t))
    return fade_edges(x / np.max(np.abs(x)), .0003, min(.3, dur / 3))


@functools.lru_cache(maxsize=512)
def pizz(midi, vel=3, cents=0.0):
    """Plucked bowed-string: short, woody, a little nasal."""
    n = ns(.55)
    t = np.arange(n) / SR
    f = float(mtof(midi)) * 2 ** (cents / 1200)
    r = rng_for("pizz", midi, vel)
    ph = TAU * np.cumsum(f * (1 + .012 * np.exp(-t * 60))) / SR
    x = np.zeros(n)
    for k in range(1, 16):
        if f * k > 9000:
            break
        a = abs(np.sin(np.pi * k * .21)) / k ** (1.35 - .06 * vel)
        x += a * np.exp(-t * (6.5 + 2.6 * k + f / 160)) * np.sin(k * ph + .3 * k)
    x += lp(r.standard_normal(n), 1400) * np.exp(-t * 150) * .12
    x = peq(peq(x, 290, 4, 1.2), 1250, 3, 1.6)
    x *= np.minimum(1, t / .0015)
    return fade_edges(x / np.max(np.abs(x)), .0003, .05)


class Mix:
    def __init__(self, seconds=DUR):
        self.n = ns(seconds)
        self.b = {k: np.zeros((self.n, 2)) for k in BUS}
        self.kicks = []
        self.rr = 0

    def add(self, bus, t, x, g=1.0, p=0.0):
        x = pan(x, p) if (x.ndim == 1 or p) else x
        i = ns(t)
        if i < 0:
            x, i = x[-i:], 0
        m = min(len(x), self.n - i)
        if m > 0:
            self.b[bus][i:i + m] += x[:m] * g

    # ---- human feel: small, repeatable timing and level variation
    def hum(self, t, amt=0.004):
        self.rr += 1
        r = rng_for("hum", self.rr, round(t, 3))
        return t + r.normal() * amt, 1 + r.normal() * .06

    def kick(self, t, g=1.0, kind="soft"):
        self.add("drums", t, kick(kind), g)
        self.kicks.append((t, g))

    def clap(self, t, g=.3):
        self.add("top", t, clap(self.rr % 4), g)
        self.rr += 1

    def hat(self, t, g=.08, o=False, p=.2):
        t2, v = self.hum(t, .002)
        self.add("top", t2, hat(self.rr % 6, o), g * v, p)

    def tab(self, t, s, g=.5, p=None, sa=293.66):
        t2, v = self.hum(t)
        p = (-.18 if s == "ge" else .22) if p is None else p
        self.add("perc", t2, tabla(s, sa, self.rr % 3), g * v, p)

    def mri(self, t, s, g=.5, p=None, sa=196.0):
        t2, v = self.hum(t)
        p = (.15 if s == "thom" else -.25) if p is None else p
        self.add("perc", t2, mridangam(s, sa, self.rr % 3), g * v, p)

    def ghu(self, t, g=.1, p=0.0):
        self.add("top", t, ghungroo(self.rr % 5), g, p)
        self.rr += 1

    def san(self, t, m, g=.4, p=0.0, dur=1.6, vel=3):
        t2, v = self.hum(t, .002)
        self.add("pluck", t2, santoor(m, dur, vel), g * v, p)

    def kal(self, t, m, g=.4, p=0.0, tone=3, dur=.9):
        self.add("pluck", t, kalimba(m, dur, tone), g, p)

    def bell(self, t, m, g=.2, p=0.0):
        self.add("pluck", t, bell(m), g, p)

    def drone(self, t0, t1, g=.5, pa=True, root=50, bright=.97, every=2.0):
        """Tanpura cycle: Pa, Sa, Sa, low Sa."""
        seq = [(0, root - 5 if pa else root - 2), (.5, root), (1.0, root), (1.5, root - 12)]
        t = t0
        while t < t1 - .01:
            for o, m in seq:
                at = t + o * every / 2
                if at < t1 - .05:
                    self.add("drone", at, tanpura(m, 3.4, bright), g * (1.1 if m == root - 12 else .8), .25 * (1 if o in (0, 1.0) else -1))
            t += every

    def pad(self, t, dur, notes, g=.3, cut=(600, 1400), rel=.9, att=.35, spread=10, bus="pad", voices=5, q=.8):
        n = ns(dur + rel)
        x = np.zeros((n, 2))
        for i, m in enumerate(notes):
            x += supersaw(mtof(m), n, (round(t, 2), i), voices, spread) * (.9 if m > 62 else 1.0)
            x += np.repeat((.30 * sine(mtof(m), n, i * .37))[:, None], 2, 1)
        y = np.linspace(0, 1, n)
        cutc = 1.55 * cut[0] * (cut[1] / cut[0]) ** np.minimum(1, y * (dur + rel) / dur)
        x = svf(x, cutc, q) / np.sqrt(len(notes))
        x *= adsr(n, att, 1.0, .85, rel)[:, None]
        self.add(bus, t, x, g)

    def stab(self, t, notes, g=.35, dur=.35, cut=3800, spread=14, dec=9, voices=7):
        n = ns(dur + .25)
        tt = np.arange(n) / SR
        x = np.zeros((n, 2))
        for i, m in enumerate(notes):
            x += supersaw(mtof(m), n, ("stab", i, m), voices, spread)
        x = svf(x, 250 + cut * np.exp(-tt * dec), .9) / np.sqrt(len(notes))
        x *= (np.minimum(1, tt / .003) * np.exp(-np.maximum(0, tt - dur) * 18))[:, None]
        self.add("stab", t, fade_edges(x, .001, .02), g)

    def bass(self, t, dur, m, g=.5, cut=420, grit=.35, dec=7):
        n = ns(dur + .06)
        tt = np.arange(n) / SR
        f = float(mtof(m))
        x = .9 * np.sin(TAU * f * tt) + .25 * np.sin(TAU * 2 * f * tt)
        s = saw(f * drift(n, ("bass", m)), n, .3) + .7 * saw(f * 1.004, n, .6)
        x += grit * svf(s, 90 + cut * (.35 + .65 * np.exp(-tt * dec)), 1.0)
        x = np.tanh(1.3 * x) * adsr(n, .006, .6, .8, .06)
        self.add("bass", t, fade_edges(x, .002, .01), g)

    def flute(self, t, notes, g=.4, p=0.0, breath=.10):
        x, _ = flute(notes, seed=round(t, 2), breath=breath)
        self.add("lead", t, x, g, p)

    def vox(self, t, dur, m, g=.3, p=0.0, gate=None, vowel=(500, 1100, 2500), glide=None):
        """Voice-like reed: saw through moving formants, chopped by a gate pattern (syllables)."""
        n = ns(dur)
        tt = np.arange(n) / SR
        f = float(mtof(m)) * drift(n, ("vox", m, t), 1.5, .004)
        if glide is not None:
            f = f * np.interp(np.linspace(0, 1, n), np.linspace(0, 1, len(glide)), glide)
        src = saw(f, n) + .5 * saw(f * 1.006, n, .4)
        wob = 1 + .18 * np.sin(TAU * 2.3 * tt + m)
        x = svf(src, vowel[0] * wob, 5, "bp") + .6 * svf(src, vowel[1] * wob, 6, "bp") + .22 * svf(src, vowel[2], 6, "bp")
        if gate is not None:
            e = np.zeros(n)
            for a, b, v in gate:
                i0, i1 = ns(a), min(n, ns(b))
                if i1 > i0:
                    seg = np.linspace(0, 1, i1 - i0)
                    e[i0:i1] = np.maximum(e[i0:i1], v * np.sin(np.pi * seg) ** .6)
            x = x * e
        self.add("fx", t, fade_edges(x, .005, .03), g, p)

    def tihai(self, end, unit, phrase, reps=3, gap=1, g=.55, accel=1.0):
        """Phrase played three times so that its final stroke lands exactly on `end` (the sam)."""
        steps = reps * len(phrase) + (reps - 1) * gap
        t = end - (steps - 1) * unit
        k = 0
        for r in range(reps):
            for s in phrase:
                at = t + k * unit
                lv = g * (.55 + .45 * k / steps)
                if s and at < end - 1e-3:
                    (self.tab if s in ("na", "tin", "tun", "ge", "te", "ke") else self.mri)(at, s, lv)
                    if s in ("na", "ta"):
                        self.tab(at, "ge", lv * .7)
                k += 1
            k += gap

    def riser(self, t0, t1, g=.25, seed=0, lo=280, hi=7800):
        self.add("fx", t0, noise_sweep(t1 - t0, lo, hi, 1.0, 1.6, seed), g)

    def revcym(self, end, dur=1.2, g=.25, seed=9):
        self.add("fx", end - dur, fade_edges(wash(dur + .4, seed)[: ns(dur)][::-1] * np.linspace(0, 1, ns(dur))[:, None] ** 1.5, .01, .004), g)

    def tek(self, t0, t1, pat, unit=S16, g=.5, kind="tab", vel=None):
        i = 0
        t = t0
        while t < t1 - 1e-6:
            for k, s in enumerate((pat[i % len(pat)] or "").split("+")):
                if s:
                    v = g * (1 if vel is None else vel[i % len(vel)])
                    (self.tab if kind == "tab" else self.mri)(t, s, v)
            i += 1
            t = t0 + i * unit

    # ---- the film's own instruments
    def gl(self, t, m, g=.3, p=0.0, dur=2.0, cents=0.0):
        self.add("pluck", t, glass(m, dur, cents), g, p)

    def pz(self, t, m, g=.4, p=0.0, vel=3, cents=0.0):
        t2, v = self.hum(t, .003)
        self.add("pluck", t2, pizz(m, vel, cents), g * v, p)

    def brass(self, t, dur, notes, g=.3, att=.5, rel=.6, cut=(220, 1500), cents=0.0, p=0.0, glide=None, shape=1.3, bus="brass"):
        """Slow brass-like swell: brightness follows loudness, every note scoops up into pitch."""
        n = ns(dur + rel)
        tt = np.arange(n) / SR
        e = np.where(tt < att, (tt / att) ** shape, 1.0) * np.clip((dur + rel - tt) / rel, 0, 1) ** 1.4
        x = np.zeros((n, 2))
        bend = 2 ** ((cents - 30 * np.exp(-tt * 9)) / 1200)
        if glide is not None:
            bend = bend * glide(tt)
        for i, m in enumerate(notes):
            x += supersaw(mtof(m), n, ("brass", round(t, 2), i), 4, 7, .6, glide=bend) * (.85 if m > 60 else 1)
        x = svf(x, cut[0] + (cut[1] - cut[0]) * e ** 1.6, .9) / np.sqrt(len(notes))
        x = np.tanh(1.2 * x) * e[:, None]
        self.add(bus, t, fade_edges(x, .003, .02), g, p)

    def sub(self, t, dur, m, g=.4, att=.02, rel=.2, beat=0.0):
        n = ns(dur)
        tt = np.arange(n) / SR
        f = float(mtof(m))
        x = np.sin(TAU * f * tt) + .22 * np.sin(TAU * 2 * f * tt + .5)
        if beat:
            x = .6 * x + .5 * np.sin(TAU * (f + beat) * tt)
        self.add("bass", t, x * np.minimum(1, tt / att) * np.clip((dur - tt) / rel, 0, 1), g)

    def shimmer(self, t0, t1, notes, g=.1, rise=True, rel=1.0, glide=0.0):
        """Thin high air: slow-beating sines in open fifths plus breath noise."""
        n = ns(t1 - t0 + rel)
        tt = np.arange(n) / SR
        u = np.clip(tt / (t1 - t0), 0, 1)
        x = np.zeros((n, 2))
        for i, m in enumerate(notes):
            for side in (0, 1):
                f = mtof(m) * 2 ** (glide * (u - 1) / 12) * (1 + (.0011 if side else -.0011))
                trem = .65 + .35 * np.sin(TAU * (2.3 + .37 * i) * tt + i + side * 1.6)
                x[:, side] += sine(f, n, i * .13) * trem / (1 + .25 * i)
        r = rng_for("shim", round(t0, 2))
        air = np.stack([bp(r.standard_normal(n), 5000, 12000) for _ in range(2)], 1) * .25
        env = (u ** 1.8 if rise else np.minimum(1, tt / .05)) * np.clip((t1 - t0 + rel - tt) / rel, 0, 1) ** 1.5
        self.add("lead", t0, (x + air) * env[:, None], g)

    def pair(self, t0, end, note, cents=80.0, g=.2, curve=None, tail=.02, width=.7, att=.3):
        """The two slabs as two tones: the left holds, the right is out of register and slides into unison at `end`."""
        n = ns(end - t0 + tail)
        tt = np.arange(n) / SR
        u = np.clip(tt / (end - t0), 0, 1)
        off = cents * (1 - u ** 1.6) if curve is None else np.interp(tt + t0, *zip(*curve))
        for side, c in ((-width, 0 * off), (width, off)):
            f = mtof(note) * 2 ** (c / 1200)
            x = sine(f, n) + .5 * sine(2 * f, n, .2) + .34 * svf(saw(f, n, .1), 1500, .8) + .12 * sine(4 * f, n)
            e = np.minimum(1, tt / att) * np.clip((end + tail - t0 - tt) / max(tail, .006), 0, 1) * (.45 + .55 * u)
            self.add("brass", t0, x * e, g, side)

    def flams(self, end, note=79, g=.3, steps=((1.5, .14, 70), (1.0, .085, 40), (.5, .04, 18)), octave=True):
        """Motif: two mallets that disagree less and less, then strike as one on `end`."""
        for k, (back, gap, cents) in enumerate(steps):
            v = g * (.7 + .12 * k)
            self.gl(end - back, note, v, -.55, 1.4)
            self.gl(end - back + gap, note, v * .95, .55, 1.4, cents)
        for p in (-.45, .45):
            self.gl(end, note, g * 1.1, p, 2.6)
        if octave:
            self.gl(end, note + 12, g * .6, 0, 2.6)
            self.gl(end, note - 12, g * .7, 0, 2.6)

    def thump(self, t, g=.6, f=41, drop=60, dur=1.2, seed=3):
        self.add("hit", t, boom(dur, f, drop, seed), g)
        self.add("perc", t, tabla("ge"), .5 * g)

    def whip(self, t, g=.2, pre=.12, post=.45, seed=0, p=0.0):
        """Camera whip: a short intake, the crack on t, and the air after it."""
        self.add("fx", t - pre, noise_sweep(pre, 900, 8000, 1.0, 1.3, seed), g * .8, p)
        self.add("fx", t, noise_sweep(post, 7000, 700, 1.0, 1.0, seed + 1, False, 2.0), g, -p)

    def tick(self, t, g=.3, f=2100, p=0.0):
        n = ns(.09)
        tt = np.arange(n) / SR
        x = np.sin(TAU * f * tt) * np.exp(-tt * 90) + .7 * np.sin(TAU * f * 2.63 * tt) * np.exp(-tt * 160)
        x += bp(rng_for("tick", f).standard_normal(n), 2500, 9000) * np.exp(-tt * 260) * .8
        x += .6 * np.sin(TAU * 330 * tt) * np.exp(-tt * 70)
        self.add("top", t, fade_edges(x, .0003, .01), g, p)

    def whistle(self, t, notes, g=.12, p=.2):
        x, _ = flute(notes, vib=.004, seed=round(t, 2), breath=.22)
        self.add("lead", t, x, g, p)

    def acc(self, t, ch, g=.28, bs=None, kickg=.7, dur=.26, clapg=.0, hitg=.3):
        """One arranged accent, exactly on t."""
        self.stab(t, ch, g, dur, 4200, 13, 7)
        self.kick(t, kickg, "hard")
        self.add("perc", t, tabla("ge"), .55 * kickg)
        self.add("perc", t, mridangam("nam"), .45 * kickg, -.2)
        if hitg:
            self.add("hit", t, boom(1.0, 39, 70, int(t) % 17), hitg)
        if bs:
            self.bass(t, .32, bs, .46, 520, .3, 6)
        if clapg:
            self.clap(t, clapg)

    # ---- bus processing
    def render(self, duck_extra=None):
        sc = np.zeros(self.n)
        tail = np.arange(ns(.42)) / SR
        shape = np.minimum(1, tail / .006) * np.exp(-np.maximum(0, tail - .05) * 9)
        for t, g in self.kicks:
            i = ns(t)
            m = min(len(shape), self.n - i)
            if m > 0:
                sc[i:i + m] = np.maximum(sc[i:i + m], shape[:m] * min(1, g))
        out = np.zeros((self.n, 2))
        hall = np.zeros((self.n, 2))
        room = np.zeros((self.n, 2))
        self.stems = {}
        for k, (gd, h, r, depth) in BUS.items():
            x = self.b[k]
            if not x.any():
                continue
            if k == "pluck":                                   # dotted-eighth ping-pong echo
                d = ns(.375)
                e = np.zeros_like(x)
                fb = hp(lp(x, 4200, 1), 500, 1)
                for rep in range(1, 5):
                    if rep * d < self.n:
                        fb = lp(fb, 3600, 1)[:, ::-1]
                        e[rep * d:] += fb[: self.n - rep * d] * .30 * .52 ** (rep - 1)
                x = x + e
                x = peq(hp(x, 170), 2200, -2.5, .8)
            elif k == "pad":
                x = peq(peq(hp(x, 120), 1700, -2.5, .8), 300, -2.5, .9)
                mid, side = (x[:, 0] + x[:, 1]) / 2, (x[:, 0] - x[:, 1]) / 2
                side = hp(side, 220) * 1.8
                x = np.stack([mid + side, mid - side], 1)
            elif k == "bass":
                x = np.tanh(lp(x, 2600) * 1.15)
            elif k == "perc":
                x = compress(np.tanh(x * 1.1), -14, 2.0, .004, .09)
                x = shelf(peq(x, 480, -2, 1.0), 5000, 3.5)
            elif k == "drums":
                x = np.tanh(1.1 * x)
            elif k == "drone":
                x = peq(hp(x, 60), 1800, -3, .7)
            elif k == "brass":
                x = peq(peq(hp(x, 45), 1500, -2, .8), 320, -2, .9)
            elif k == "stab":
                x = peq(hp(x, 140), 1700, -3, .8)
            elif k == "lead":
                x = hp(x, 250)
            if depth:
                x = x * (1 - depth * sc)[:, None]
            x = x * db(gd)
            self.stems[k] = x
            out += x
            if h:
                hall += x * h
            if r:
                room += x * r
        hall = compress(hall, -24, 2, .03, .3)
        wet = convolve(hall * (1 - .35 * sc)[:, None], IR_HALL) * 1.0
        wet = peq(wet, 1600, -2.0, .7)
        self.stems["hall"] = wet
        wetr = convolve(room, IR_ROOM) * .8
        self.stems["room"] = wetr
        return out + wet + wetr


# ============================================================== sections

def hook():
    """0 to 5 s at street level. Rendered separately so it can be cut dead and then run backwards."""
    m = Mix(6.0)
    # 0.0 already moving: engine low end, cables streaming past
    m.add("hit", 0, boom(1.6, 36.7, 80, 1), .5)
    m.add("fx", 0.0, noise_sweep(.5, 500, 7000, 1.0, 1.3, 11), .34)
    m.brass(0.0, 3.4, [31, 38, 43], .34, .4, .1, (160, 900), cents=0)
    m.brass(0.0, 3.4, [46, 50], .20, 2.6, .1, (200, 1300))
    m.whip(0.5, .42, .30, .6, 12)
    m.add("hit", .5, boom(1.4, 36.7, 100, 2), .75)
    m.add("fx", .5, wash(1.8, 21), .22)
    riff = [31, 31, 43, 31, 34, 31, 43, 32, 31, 31, 43, 31, 36, 34, 32, 30]
    for i in range(28):                                        # 0 to 3.5
        t = i * S16
        m.bass(t, .105, riff[i % 16] + 12, .42 + .006 * i, 1100 + 30 * i, .55, 16)
    for b in range(7):
        t = b * BEAT
        m.kick(t, .85, "hard")
        if b % 2:
            m.clap(t, .24 + .02 * b)
        m.hat(t + E8, .09, True)
        m.hat(t + S16, .06)
        m.hat(t + E8 + S16, .06, p=-.3)
    vel = [1, .55, .4, .7, .9, .4, .7, .5]
    m.tek(0.0, 3.5, ["thom", "ta", "ki", "ta", "dhi", "ki", "ta", "ki", "thom", "ki", "ta", "nam", "dhi", "ta", "ki", "ta"], S16, .40, "mri", vel)
    m.tek(1.0, 3.5, ["ge", None, "te", "na", None, "ge", "te", "ke"], S16, .34)
    # the pulses arriving at the drum: something is leaning on this
    for t, nt in ((1.0, 67), (1.5, 70), (2.0, 74)):
        m.gl(t, nt, .42, -.3, 1.2)
        m.gl(t, nt + 12, .22, .3, 1.0)
        m.stab(t, [nt - 12, nt - 5], .20, .12, 3600, 10, 14, 5)
        m.add("fx", t - .25, noise_sweep(.25, 1500, 6000, 2.0, 1.2, 13), .10)
    # 2.0 price tag: a cash-register wink; 2.5 grip
    m.bell(2.0, 91, .16, .4)
    m.ghu(2.0, .18, .4)
    m.mri(2.5, "nam", .7, .2)
    for t, nt in ((2.5, 55), (2.75, 58), (3.0, 61)):
        m.pz(t, nt, .42, .2)
    m.riser(2.5, 3.5, .26, 14, 250, 5200)
    # 3.5 yanked out: a hole, one cheerful tick, then the fall
    m.stab(3.5, [61, 67, 73], .26, .06, 5200, 16, 18, 5)
    m.add("pluck", 3.5, pizz(43, 5), .5)
    m.gl(3.75, 91, .30, .25, .5)
    m.gl(3.75 + .0625, 95, .24, .3, .5)
    m.add("fx", 3.5, noise_sweep(.5, 300, 9000, .9, 2.2, 15), .34)
    # 4.0 COLLAPSE
    for i, (o, g) in enumerate(((0, 1.0), (.5, .5), (.75, .6))):
        m.add("hit", 4.0 + o, boom(1.8 if not i else .9, 34 + 2 * i, 130 - 20 * i, 4 + i), g)
    m.kick(4.0, 1.0, "hard")
    m.add("fx", 4.0, wash(1.6, 31), .42)
    m.whip(4.0, .5, .10, .5, 16, -.7)                          # two cables snap
    m.whip(4.12, .42, .06, .5, 18, .7)
    m.stab(4.0, [43, 44, 49, 55, 61, 62], .60, .5, 5200, 26, 3, 7)
    n = ns(1.0)
    ramp = np.linspace(0, 1, n)
    fall = np.zeros((n, 2))
    for i, nt in enumerate((79, 74, 73, 67, 61)):
        fall += supersaw(mtof(nt), n, ("fall", i), 5, 24, glide=2 ** (-ramp ** .7 * (14 + 3 * i) / 12))
    m.add("stab", 4.0, svf(fall, 5200 * np.exp(-ramp * 1.5) + 200, 1.2) * np.exp(-ramp * .9)[:, None], .30)
    k, t = 0, 4.0                                              # towers topple domino-style
    while t < 4.98:
        m.mri(t, ("thom", "dhi", "thom", "nam")[k % 4], .75 - .02 * k, -.6 + (k * .23) % 1.2)
        if k % 2:
            m.tab(t, "ge", .55, .6 - (k * .31) % 1.2)
        t += max(.045, .125 - .006 * k)
        k += 1
    for i in range(16):
        m.bass(4.0 + i * .0625, .06, 43 - i // 2, .4, 1800, .6, 16)
    m.stab(4.5, [42, 48, 49, 54, 60], .42, .3, 4200, 26, 6)
    m.add("hit", 4.9, boom(.6, 41, 160, 8), .7)
    return np.tanh(m.render() * 1.15) * .95


def compose():
    m = Mix()

    # ------------------------------------------------ 5.0 dead stop (hook inserted in build), 6.5 rewind, 8.5 thud
    m.sub(5.02, 1.52, 31, .34, .12, .05, 1.1)
    m.add("hit", 8.5, boom(1.4, 41, 70, 6), .8)                # drum drops home
    m.add("perc", 8.5, mridangam("thom"), .7)
    m.gl(8.5, 55, .22, 0, 1.6)

    # ------------------------------------------------ 9.0 to 10.5 the crane
    crane(m, 9.0, 10.5, 1.0)
    m.add("fx", 10.5, wash(2.4, 41), .20)
    m.add("hit", 10.5, boom(1.6, 49, 40, 7), .34)
    m.pad(10.5, .5, [55, 62, 69], .24, (900, 1300), .25, .02)
    m.pair(10.5, 11.0, 67, 95, .20, att=.04)
    m.flams(11.0, 79, .34, ((.5, .1, 55), (.25, .05, 28)))
    # 11.0 soft unison: the lock
    m.kick(11.0, .6, "deep")
    m.add("hit", 11.0, boom(2.2, 49, 40, 8), .42)
    m.add("perc", 11.0, tabla("tun"), .30)
    m.sub(11.0, 2.1, 31, .28, .01, .7)
    m.pad(11.0, 2.0, SKY[1:] + [67], .40, (1500, 800), .8, .02, 9)
    m.tick(11.0, .22, 1700)
    m.drone(11.0, 13.0, .26, root=43, every=2.0)
    for i, nt in enumerate([67, 74, 81, 74, 71, 78, 81, 86]):   # pulses flowing through the calm city
        m.gl(11.25 + i * E8 * .875, nt, .16, .5 * (-1) ** i, 1.5)
    m.kick(12.0, .34, "deep")

    # ------------------------------------------------ 13 to 27: problem. Wry, plucked, then out of register
    problem(m)

    # ------------------------------------------------ 27 to 31: two slabs
    reveal(m)
    hit(m, 31.0, 1.0, 4.0)
    for i, (t, nt) in enumerate(((32.0, 86), (32.5, 81), (33.0, 90), (33.5, 83), (34.0, 88), (34.25, 86), (34.5, 81), (34.75, 79))):
        m.gl(t, nt, .13, .5 * (-1) ** i, 1.8)
    for t in (33.0, 33.5, 34.0, 34.5):
        m.kick(t, .3, "deep")
    m.tek(33.0, 35.0, ["ge", None, "tin", None, "na", None, "te", "ke"], S16, .20)

    model(m)
    plan(m)
    gate(m)
    live(m)
    back(m)
    highlights(m)
    close(m)
    return m


def crane(m, t0, t1, g, big=False):
    """Street to zenith: the sub lifts off, brass opens upward through stacked fifths, glass runs ahead, shimmer arrives."""
    d = t1 - t0
    m.sub(t0, d, 31, .36 * g, .03, .25)
    for i, nt in enumerate((43, 50, 57, 64, 71)):               # each fifth enters higher and later
        a = t0 + d * i / 5.2
        m.brass(a, t1 - a - .03, [nt], .30 * g, (t1 - a) * .95, .05, (220, 2200 + 500 * i), p=.28 * (-1) ** i * (i > 0))
    n = ns(d)
    u = np.linspace(0, 1, n)
    x = np.zeros((n, 2))
    for i, nt in enumerate((31, 38, 43, 50)):                   # the lift itself: two octaves in one curve
        x += supersaw(mtof(nt), n, ("crane", t0, i), 5, 10, glide=2 ** (2 * (3 * u ** 2 - 2 * u ** 3)))
    x = svf(x, 260 * (7000 / 260) ** (u ** 1.3), .95) * (u ** 1.4 * .9 + .05)[:, None] * .4
    m.add("pad", t0, fade_edges(x, .02, .015), .62 * g)
    run = [55, 62, 69, 74, 76, 81, 83, 86, 88, 90, 93, 95, 98, 100]
    t, k = t0 + d * .12, 0
    while t < t1 - .03:
        m.gl(t, run[min(k, len(run) - 1)], (.10 + .016 * k) * g, .6 * (-1) ** k, 1.2)
        t += max(.0625, d * (.115 - .006 * k))
        k += 1
    m.shimmer(t0 + d * .2, t1, [86, 93, 98], .075 * g, True, .6, 5)
    m.add("fx", t0, noise_sweep(d - .01, 160, 9000, .9, 1.7, 42 + int(t0), True, 2.2), .42 * g)
    k = 0
    for u0 in np.arange(0, 1, .125 if not big else .0833):
        at = t0 + d * u0
        m.add("perc", at, mridangam(("thom", "ta", "dhi", "ta")[k % 4], 196.0, k % 3), (.10 + .34 * u0) * g, -.5 + (k * .37) % 1)
        k += 1
    m.revcym(t1 - .01, min(1.2, d), .40 * g, 44)


def problem(m):
    S = 13.0
    m.add("hit", S, boom(2.2, 41, 40, 9), .36)
    tune = [67, None, 71, None, 74, 71, None, 69, 67, None, 62, None, 64, 66, 67, None]     # correct, jaunty, 2 s
    bassl = [(0, 43), (.5, 50), (1.0, 43), (1.5, 47)]
    walk = {15: 40, 17: 45, 19: 38, 21: 41, 23: 42}

    def line(t0, t1, cents=0.0, shift=0, skip=(), g=.34, p=0.0, late=0.0, step=S16):
        i, t = 0, t0
        while t < t1 - 1e-6:
            nt = tune[i % 16]
            if nt and (i % 16) not in skip:
                m.pz(t + late, nt + shift, g * (1.15 if i % 4 == 0 else .9), p, 3, cents)
            i += 1
            t = t0 + i * step

    # oom-pah, always the same shrug
    for b in np.arange(13.0, 23.5, 1.0):
        r = 43 if b < 15 else walk.get(int(b) // 2 * 2 + 1, 43)
        m.pz(float(b), r, .50, -.1, 2)
        m.pz(b + .5, r + 12 + 3 + (int(b) % 2), .22, .25, 2)
        m.pz(b + .5, r + 19, .20, .25, 2)
        m.add("perc", b + .5, tabla("te", 293.66, int(b) % 3), .15, .3)
        if int(b) % 2:
            m.mri(float(b) + .75, "ki", .16, -.4)
    # 13-16 the one true picture (two octaves in register)
    line(13.0, 15.75, 0, 0, (), .34, -.15)
    line(13.0, 15.75, 0, 12, (2, 5, 9, 13), .13, .2)
    # 16 diagram: an old drawing; two notes simply missing; a coffee ring lands
    m.add("fx", 16.0, noise_sweep(.2, 3000, 5200, 4, 1, 51), .05)
    line(16.0, 18.0, -22, 0, (4, 11), .32, -.45)
    m.mri(16.5, "dhi", .48, -.3)
    m.gl(16.5, 62, .14, -.3, .5)
    # 18 console: moved on (up a sixth of a tone, half a step ahead); the drum swells
    line(18.0, 19.5, 34, 3, (6,), .32, .45, -.03)
    m.tick(18.0, .22, 1500, .5)
    for i in range(6):
        m.bass(18.5 + i * .07, .08, 31 + i, .24 + .02 * i, 500, .3, 8)
    # 19.5 bill: unrolls, unrolls, keeps going
    dn = [79, 78, 76, 74, 73, 71, 69, 67, 66, 64, 62, 61, 59, 57, 55, 54, 52, 50, 49, 47, 45, 43]
    for i, nt in enumerate(dn):
        m.pz(19.5 + i * .0833, nt, .32 - .004 * i, .5 - .045 * i, 3, 3 * i)
    for i, t in enumerate((20.0, 20.5, 21.0)):
        m.thump(t, .30 + .06 * i, 43 - 2 * i, 40, .8, 52 + i)
    m.bell(19.5, 88, .07, .4)
    # 21.5 agent: cheerful extra notes nobody asked for
    line(21.5, 23.5, 0, 0, (), .24, 0)
    for t0 in (22.0, 22.5):
        for i, nt in enumerate((79, 83, 86, 91)):
            m.kal(t0 + i * .0625, nt + (2 if t0 > 22.2 else 0), .34, .5 - .2 * i, 3, .4)
        m.mri(t0, "nam", .42, .4)
    # 23.5 all four versions at once: hopelessly out of register, speeding
    for k, (c, sh, p, late) in enumerate(((-38, 0, -.6, 0), (30, 3, .6, -.03), (62, -2, -.25, .05), (-70, 12, .3, .02), (48, 7, 0, .07))):
        line(23.5, 25.5, c, sh, (), .22 + .02 * k, p, late)
    cl = np.arange(23.5, 25.45, .09)
    for i, t in enumerate(cl):
        m.mri(float(t), ("ki", "ta", "ki", "nam")[i % 4], .10 + .012 * i, -.6 + (i * .41) % 1.2)
    m.brass(23.5, 1.95, [43, 44, 50, 51, 57], .34, 1.8, .05, (220, 1900), glide=lambda tt: 2 ** (tt * .5 / 12))
    m.riser(23.5, 25.5, .16, 53, 300, 4200)
    # 24.5 a big cheerful tick
    for nt, p in ((74, -.3), (78, 0), (81, .3), (86, 0)):
        m.gl(24.5, nt, .26, p, 1.4)
    m.bell(24.5, 86, .14)
    m.ghu(24.5, .16)
    # 25.5 crack
    n = ns(1.5)
    fall = 2 ** (-np.linspace(0, 1, n) ** .6 * 9 / 12)
    crack = np.zeros((n, 2))
    for i, nt in enumerate((86, 81, 78, 87)):
        crack += supersaw(mtof(nt - 12), n, ("crack", i), 5, 30, glide=fall)
    crack = svf(crack, 3800 * np.exp(-np.arange(n) / SR * 2.4) + 180, 1.0) * np.exp(-np.arange(n) / SR * 1.9)[:, None]
    m.add("stab", 25.5, fade_edges(crack, .001, .2), .36)
    m.add("hit", 25.5, boom(2.0, 36, 100, 10), .85)
    m.add("fx", 25.5, wash(1.4, 52), .20)
    m.add("perc", 25.5, mridangam("ta"), .7)
    m.add("perc", 25.5, tabla("ge"), .7)
    m.sub(25.5, 1.6, 30, .34, .02, .2, .9)
    m.brass(25.5, 1.45, [42, 43, 49], .26, .9, .1, (180, 700))
    m.riser(26.0, 27.0, .18, 54, 200, 3200)


def reveal(m):
    """Two colossal slabs: same chord, different pitch. The right one is pushed into register."""
    curve = [(27.0, 130), (27.96, 60), (28.0, -90), (28.35, 110), (28.8, -60), (29.3, 62), (29.48, 62), (29.52, 36), (29.98, 36),
             (30.02, 18), (30.48, 18), (30.52, 7), (30.94, 7), (31.0, 0)]
    ts, cs = zip(*curve)
    off = lambda tt: 2 ** (np.interp(tt + 27.0, ts, cs) / 1200)
    for side, gl in ((-1, None), (1, off)):
        m.brass(27.0, 3.55, [31, 38, 43, 50], .42, .9, .12, (200, 1700), p=.75 * side, glide=gl)
        m.brass(28.0, 2.55, [57, 62], .22, 2.4, .12, (240, 2000), p=.6 * side, glide=gl)
    m.pair(28.0, 31.0, 67, curve=[c for c in curve if c[0] >= 28], g=.13, att=.6)
    # rushing in, scraping the lens
    for i, p in enumerate((-.9, .9)):
        x = noise_sweep(1.0, 180, 2600, 1.6, 1.5, 61 + i)
        m.add("fx", 27.0 + .04 * i, x[: ns(.95)], .30, p)
    m.sub(27.0, 1.0, 31, .22, .6, .02)
    for i in range(16):
        m.add("perc", 27.0 + i * S16 / 2, mridangam("ki" if i % 2 else "ta", 196.0, i % 3), .10 + .03 * i, .7 * (-1) ** i)
    # 28.0 collision
    m.kick(28.0, .9, "hard")
    m.add("hit", 28.0, boom(2.4, 36.7, 120, 62), .95)
    m.add("fx", 28.0, wash(1.8, 63), .36)
    for nt, c in ((62, 0), (62.6, 0), (68.4, 0), (75.2, 0)):     # struck steel
        m.add("pluck", 28.0, bell(nt)[: ns(2.0)], .16)
    m.stab(28.0, [43, 44, 50, 55, 56], .40, .4, 4200, 24, 5)
    m.add("fx", 28.3, noise_sweep(1.0, 900, 260, 3.0, 1.0, 64, False, 1.2), .18)   # grind
    m.add("fx", 28.8, noise_sweep(.7, 300, 1100, 3.0, 1.0, 65, False, 1.2), .14)
    m.sub(28.0, 2.6, 31, .30, .02, .4)
    # nudge, nudge, click: closer each time
    for k, t in enumerate((29.5, 30.0, 30.5)):
        m.thump(t, .48 - .12 * k, 49, 40, .7, 66 + k)
        m.tick(t, .22 + .05 * k, 1300 + 500 * k, .3)
        m.gl(t, 79, .24, -.6, 1.2)
        m.gl(t + (.12, .06, .025)[k], 79, .24, .6, 1.2, (62, 36, 12)[k])
    for i in range(6):
        m.kick(28.5 + i * BEAT * .5 if i < 4 else 30.0 + (i - 4) * .25, .22, "deep")
    m.shimmer(28.6, 30.96, [79, 86, 93], .06, True, .04, 2)
    m.add("fx", 28.6, noise_sweep(2.34, 220, 8500, .9, 1.9, 69, True, 2.8), .34)
    m.revcym(30.96, 1.3, .46, 70)


def model(m):
    S = 35.0
    m.add("hit", S, boom(1.4, 49, 40, 11), .30)
    m.add("hit", 36.0, boom(1.0, 55, 50, 12), .36)              # the 1 lies down
    m.mri(36.0, "thom", .5)
    m.gl(35.25, 74, .22, -.2)
    m.gl(35.75, 79, .22, .2)
    prog = [([43, 55, 59, 62, 69], 43), ([40, 52, 59, 62, 67], 40), ([48, 55, 59, 64, 67], 36), ([45, 52, 60, 64, 67], 45), ([43, 50, 57, 62, 69], 43)]
    for i, (ch, bs) in enumerate(prog):
        m.pad(35 + 2 * i, 2.0, ch, .16 + .015 * i, (420, 900), .6, .4)
        if i >= 1:
            for o, dd in ((0, .3), (.375, .16), (.75, .2), (1.0, .3), (1.375, .16), (1.5, .3)):
                if 35 + 2 * i + o >= 37.5:
                    m.bass(35 + 2 * i + o, dd, bs - (12 if bs > 43 else 0), .38, 380, .25, 9)
    # one layer per block
    arp(m, 36.5, 45.0, E8, [79, 74, 81, 74, 83, 79, 81, 74], .18, "kal", .5, 4, .7)                 # route
    for i, b in enumerate(np.arange(37.0, 44.9, E8)):                                               # api: pizz off-beats
        if i % 4 != 0:
            m.pz(float(b) + S16, (67, 62, 71, 64)[i % 4], .24, .35, 3)
    for b in np.arange(38.0, 44.9, BEAT):                                                           # results: the drum, literally
        m.kick(float(b), .50)
        m.hat(float(b) + E8, .05)
    m.tek(38.0, 44.75, ["ge", None, None, "te", "na", None, "ke", None, "tin", None, "te", None, "na", None, "te", "ke"], S16, .26)
    for i, t in enumerate((36.5, 37.0, 37.5, 38.0)):            # extrusions, stacking fifths
        nt = (55, 62, 69, 76)[i]
        m.stab(t, [nt, nt + 12], .24, .14, 3600, 10, 12, 5)
        m.gl(t, nt + 12, .30, (-.5, -.2, .2, .5)[i], 1.6)
        m.thump(t, .28, 52 + 3 * i, 50, .6, 70 + i)
    for i, t in enumerate((38.25, 38.625, 39.0, 39.375)):       # cables draw
        m.add("fx", t, noise_sweep(.3, 1500, 5200, 3.5, 1.0, 74 + i), .06, (-.5, .5, -.2, .2)[i])
        m.gl(t + .3, (83, 86, 88, 90)[i], .12, (.5, -.5, .2, -.2)[i], 1.2)
    m.add("fx", 39.5, noise_sweep(1.0, 300, 4200, 1.0, 1.5, 78), .16)
    # 40.5 to 42: one tune on four instruments (map, source, api, agent)
    faces = ("gl", "pz", "san", "kal")
    for k, t in enumerate((40.5, 41.0, 41.5, 42.0)):
        for i, nt in enumerate((74, 79, 81)):
            at = t + (0, S16, E8)[i]
            if faces[k] == "gl":
                m.gl(at, nt + 12, .34, -.4, 1.2)
            elif faces[k] == "pz":
                m.pz(at, nt, .55, .4, 5)
            elif faces[k] == "san":
                m.san(at, nt, .42, -.3, 1.2, 4)
            else:
                m.kal(at, nt + 12, .46, .3, 5, .7)
        m.thump(t, .34, 55, 60, .7, 80 + k)
        m.clap(t, .16)
        m.whip(t, .10, .10, .25, 82 + k, (-.6, .6)[k % 2])
        m.kick(t, .6)
    # 43.0, 43.5: the same change, everywhere at once
    for j, t in enumerate((43.0, 43.5)):
        for nt in (67, 74, 81):
            m.gl(t, nt + 12, .22, 0, 1.8)
            m.san(t, nt, .24, 0, 1.4, 4)
            m.pz(t, nt, .26, 0, 4)
        m.stab(t, [55, 62, 67, 71, 74], .26 - .06 * j, .25, 3800, 10, 7)
        m.thump(t, .5 - .15 * j, 49, 60, .9, 86)
        m.kick(t, .7)
    m.riser(44.25, 45.0, .08, 88, 500, 4000)


def plan(m):
    m.add("hit", 45.0, boom(1.6, 41, 40, 13), .40)
    prog = [(45, 2, [40, 52, 59, 62, 66], 40), (47, 2, [45, 52, 59, 60, 64], 33), (49, 2, [48, 55, 59, 62, 64], 36), (51, 2.5, [47, 54, 57, 62, 64], 35)]
    for t, d, ch, bs in prog:
        m.pad(t, d, ch, .18, (450, 820), .6, .4, 9)
        for k in range(int(d / E8)):
            if k % 4 != 1:
                m.bass(t + k * E8, .16, bs + (12 if k % 4 == 3 else 0), .30, 340, .25, 12)
    # two lanes in canon: current (left, mallet) and proposed (right, glass), the sheet laid a sixteenth out of register
    lane = [76, 79, 83, 78, 81, 79, 74, 78]
    arp(m, 45.0, 53.5, E8, lane, .18, "kal", 0, 4, .7, 3)
    for i in range(30):                                        # from 46.0, the tracing sheet; its offset closes as it seats
        t = 46.0 + i * E8
        if t < 53.5:
            m.gl(t + max(.02, S16 - .004 * i), lane[(i + 4) % 8], .13, .65, 1.0, max(4, 24 - i))
    m.add("fx", 45.8, noise_sweep(.5, 500, 5000, 1.2, 1.3, 90), .14, .5)
    m.add("fx", 46.0, wash(1.2, 91), .06)
    for b in np.arange(45.5, 53.5, BEAT):
        m.kick(float(b), .40 if b % 1 == 0 else .18)
        m.hat(float(b) + E8, .045)
        m.hat(float(b) + E8 + S16, .025, p=-.4)
    m.tek(45.0, 53.5, ["na", None, "te", None, "ke", "te", "na", None, "ge", None, "te", "ke", "tin", None, "te", None], S16, .20)
    for i, t in enumerate((48.0, 48.5)):                       # new: gear, slabs
        m.kal(t, 88 + 3 * i, .36, .3, 4, .6)
        m.thump(t, .30, 55, 50, .6, 92 + i)
        m.stab(t, [67 + 4 * i, 74 + 4 * i], .14, .12, 3400, 10, 12, 5)
    for i in range(4):
        m.gl(48.5 + i * E8, (81, 83, 86, 88)[i], .12, -.4 + .27 * i, 1.2)
    for i in range(9):                                         # the counter rolls
        m.tick(49.95 + i * .0611, .10 + .012 * i, 1900 + 90 * i, .3)
    m.acc(50.5, [52, 59, 64, 67, 74], .24, 36, .7, .3, .14, .36)      # +$8
    m.bell(50.5, 91, .12, .3)
    m.ghu(50.5, .16, .3)
    for i in range(6):                                         # six calm pips
        m.gl(51.5 + i * S16, (74, 76, 79, 81, 83, 86)[i], .20, -.5 + .2 * i, 1.2)
    m.whip(52.5, .20, .25, .4, 94)
    m.kick(52.5, .6)
    m.add("hit", 52.5, boom(1.0, 46, 50, 95), .34)
    # 53.5 someone pulls the drum
    m.add("hit", 53.5, boom(2.2, 36.7, 80, 96), .70)
    m.add("fx", 53.5, wash(1.4, 97), .14)
    m.stab(53.5, [43, 49, 50, 56, 62], .34, .5, 3000, 24, 5)
    strain = lambda tt: 2 ** (np.minimum(tt / 2.45, 1) ** 1.6 * 1.6 / 12)
    m.brass(53.5, 2.42, [31, 32, 38], .36, 2.2, .03, (170, 1500), glide=strain)
    m.brass(53.5, 2.42, [61, 62, 68], .20, 2.4, .03, (240, 2400), glide=strain)
    for i, t in enumerate(np.concatenate([np.arange(53.5, 55.0, .25), np.arange(55.0, 55.9, .125)])):
        m.add("perc", float(t), mridangam("thom" if i % 2 == 0 else "ki", 196.0, i % 3), .20 + .022 * i, -.3 + .6 * (i % 2))
    m.sub(53.5, 2.4, 30, .28, .1, .03, 1.4)
    m.whip(55.0, .26, .2, .4, 98)
    m.add("hit", 55.0, boom(1.0, 41, 70, 99), .46)
    m.riser(54.4, 55.97, .24, 100, 240, 6200)
    # 56.0 refused
    m.kick(56.0, 1.0, "hard")
    m.add("hit", 56.0, boom(1.5, 41, 120, 101), 1.0)
    m.add("perc", 56.0, mridangam("thom"), .9)
    m.add("perc", 56.0, tabla("ge"), .8)
    m.add("top", 56.0, clap(1), .45)
    m.stab(56.0, [31, 38, 43, 44], .60, .09, 2600, 10, 12)
    # 56.5 near silence: two tones that do not agree yet, breathing
    n = ns(2.1)
    tt = np.arange(n) / SR
    br = np.sin(np.pi * np.clip(tt / 2.05, 0, 1)) ** 1.2
    for p, c in ((-.7, 0), (.7, 34)):
        f = float(mtof(67)) * 2 ** (c / 1200)
        m.add("lead", 56.55, (np.sin(TAU * f * tt) + .3 * np.sin(TAU * 2 * f * tt)) * br, .035, p)
    m.sub(56.6, 1.9, 31, .07, .6, .6)


def gate(m):
    S = 58.5
    m.add("hit", S, boom(1.6, 41, 60, 14), .55)
    m.add("fx", S, wash(1.4, 103), .10)
    riff = [(0, .3, 40), (.375, .2, 40), (.75, .14, 43), (1.0, .3, 45), (1.375, .1, 46), (1.5, .2, 47), (1.75, .16, 43)]
    for b in range(4):
        t0 = S + 2 * b
        for o, d, nt in riff:
            t = t0 + o + (.02 if (o / S16) % 2 else 0)
            if t < 67.0:
                m.bass(t, d, nt, .46, 620, .42, 9)
        m.pad(t0, 2.0, ([40, 52, 59, 62, 67], [45, 52, 60, 64, 67], [40, 52, 59, 62, 66], [43, 50, 59, 62, 69])[b], .15, (420, 700), .5, .2)
        for o in (.5, 1.25, 1.5):                              # brassy off-beat answers
            if t0 + o < 66.9:
                m.stab(t0 + o, [64, 67, 71, 74] if b % 2 == 0 else [64, 69, 72, 76], .13, .11, 2600, 10, 13, 5)
    for b in np.arange(S, 67.0, BEAT):
        k = int(round((b - S) / BEAT))
        if k % 4 in (0, 3):
            m.kick(float(b), .7, "hard")
        if k % 4 == 1:
            m.kick(float(b) + .375, .5)
        if k % 4 == 2:
            m.clap(float(b), .30)
        for o, g in ((0, .05), (S16 + .022, .03), (E8, .07), (E8 + S16 + .022, .035)):
            m.hat(float(b) + o, g, False, .3)
    m.tek(S, 67.0, ["ge+na", None, "te", "na", None, "ge", "te", "ke", "na", None, "ge", None, "tin", "te", "na", "ke"], S16, .30)
    # two askers, same phrase: one woody, one electric
    for i, nt in enumerate((64, 67, 71, 69)):
        m.pz(58.9 + i * E8, nt + 12, .34, -.6, 4)
        m.kal(60.3 + i * E8, nt + 12, .32, .6, 4, .5)
    m.thump(60.5, .34, 52, 50, .6, 104)
    m.thump(61.0, .34, 52, 50, .6, 104)
    m.acc(62.0, [52, 59, 64, 67], .20, 40, .6, .22, 0, .36)     # door
    for i, t in enumerate((62.5, 63.0, 63.5)):                  # three slots: clunk, clunk, clunk
        m.thump(t, .42, 49 + 4 * i, 60, .7, 105 + i)
        m.mri(t, "dhi", .55, (-.4, 0, .4)[i])
        m.gl(t, (71, 74, 79)[i], .22, (-.4, 0, .4)[i], 1.0)
    for p, o in ((-.6, 0), (.6, .06)):                          # record: two identical stamps
        m.add("perc", 64.0 + o, mridangam("thom"), .6, p)
        m.add("pluck", 64.0 + o, glass(76, 1.0), .22, p)
        m.add("top", 64.0 + o, clap(2), .12, p)
    # 65 to 67 the dial: five notches, opening
    for i, t in enumerate((65.0, 65.5, 66.0, 66.5, 67.0)):
        m.tick(t, .50, 1300 + 260 * i, 0)
        m.thump(t, .30, 55 + 3 * i, 50, .5, 110 + i)
        nt = (55, 62, 69, 76, 83)[i]
        m.gl(t, nt, .34, 0, 1.4)
        m.gl(t, nt + 12, .16, 0, 1.2)
        for q in range(1, 4):
            m.tick(t + q * S16, .10, 2600, .4 * (-1) ** q)
    m.shimmer(65.0, 67.1, [83, 90], .03, True, .3)
    for i, t in enumerate((67.5, 67.7)):                        # ticks back: five, four, three
        m.tick(t, .36, 1900 - 300 * i, 0)
    m.gl(67.7, 69, .22, 0, 2.2)
    m.sub(67.7, 1.3, 33, .10, .05, .9)
    m.add("fx", 67.2, noise_sweep(.9, 4500, 250, 1.0, 1.0, 116, False, 1.8), .10)
    # 68 to 70 waiting
    n = ns(2.0)
    tt = np.arange(n) / SR
    th = sine(mtof(81) * (1 + .006 * np.sin(TAU * 1.1 * tt)), n) * np.minimum(1, tt / .7) * np.clip((2.0 - tt) / .5, 0, 1)
    m.add("lead", 68.0, th, .018)
    m.kal(69.0, 86, .11, -.2, 1, 1.0)                           # it blinks
    m.kal(69.125, 91, .11, .2, 1, 1.2)


def live(m):
    # 70 to 71.5: the press
    m.sub(70.0, 1.5, 31, .22, .9, .05, .7)
    m.brass(70.0, 1.46, [31, 38, 43], .30, 1.4, .04, (170, 900))
    m.pair(70.4, 72.0, 67, 85, .16, att=.8)
    m.shimmer(70.5, 71.48, [79, 86], .05, True, .03, 3)
    m.add("fx", 70.3, noise_sweep(1.19, 200, 5200, .9, 1.8, 120), .22)
    m.kick(71.5, .8, "hard")
    m.add("hit", 71.5, boom(.9, 46, 90, 121), .72)
    m.add("perc", 71.5, mridangam("thom"), .8)
    m.tick(71.5, .3, 900)
    m.revcym(71.985, .48, .50, 122)
    m.gl(71.75, 79, .24, -.55, .8)
    m.gl(71.79, 79, .24, .55, .8, 22)
    # 72.0 THE hit
    hit(m, 72.0, 1.22, 2.4, big=True)
    # 73 to 78: propulsion
    steps = [(73.0, 1.5, [48, 55, 60, 64, 67], 36), (74.5, 1.0, [50, 57, 62, 66, 69], 38), (75.5, 1.0, [52, 59, 64, 67, 71], 40),
             (76.5, 1.5, [54, 57, 62, 66, 74], 42)]
    for t, d, ch, bs in steps:
        m.pad(t, d, ch, .20, (800, 1500), .2, .05, 11)
        for k in range(int(d / S16)):
            m.bass(t + k * S16, .10, bs + (12 if k % 4 == 2 else 0), .40, 560 + 20 * k, .34, 14)
    for b in np.arange(73.0, 77.5, BEAT):
        m.kick(float(b), .72)
        m.hat(float(b) + E8, .07, True)
        m.hat(float(b) + S16, .04, p=-.4)
        m.hat(float(b) + E8 + S16, .04, p=.4)
        if b % 1 == 0:
            m.clap(float(b), .18)
    m.tek(72.5, 77.5, ["ge+na", "te", "na", "te", "ge", "na", "te", "ke"], S16, .32, "tab", [1, .5, .8, .5, .9, .7, .5, .6])
    m.tek(73.0, 77.5, ["thom", None, "ta", "ki", "dhi", None, "ta", "ki"], S16, .26, "mri")
    arp(m, 73.0, 77.5, S16, [79, 83, 86, 91, 86, 83, 88, 86], .11, "kal", .6, 4, .5)
    for i, (t, ch, bs) in enumerate(((73.5, [60, 64, 67, 72, 79], 36), (74.5, [62, 66, 69, 74, 81], 38), (75.5, [64, 67, 71, 76, 83], 40), (76.5, [66, 69, 74, 78, 86], 42))):
        m.acc(t, ch, .30 + .02 * i, None, .85, .24, .16, .42)   # four gates, each a step higher
        m.gl(t, ch[-1], .34, 0, 1.6)
        m.whip(t, .16, .16, .35, 124 + 2 * i, (-.6, .6)[i % 2])
    for i in range(8):
        m.gl(76.75 + i * S16 / 1.4, 86 + (i % 4) * 2, .10, -.6 + .17 * i, .7)      # verify: a scan ring
    crane(m, 77.0, 77.99, .75)
    for t, g in ((77.5, .62), (77.75, .72)):                    # two blocks find their seats
        m.kick(t, .7, "hard")
        m.add("hit", t, boom(.8, 43, 80, 132), g)
        m.add("perc", t, mridangam("thom"), .8)
    # 78.0 live
    m.kick(78.0, 1.0, "hard")
    m.add("hit", 78.0, boom(2.4, 36.7, 90, 133), .80)
    m.add("fx", 78.0, wash(3.2, 134), .32)
    m.bell(78.0, 86, .14)
    for p in (-.45, .45):
        m.gl(78.0, 91, .24, p, 2.4)
    prog = [(78.0, 1.0, [55, 62, 67, 71, 74], 43), (79.0, 1.0, [54, 62, 66, 69, 74], 42), (80.0, 1.0, [52, 60, 64, 67, 71], 36)]
    for t, d, ch, bs in prog:
        m.pad(t, d, ch, .32, (1400, 2000), .35, .02, 12, voices=7)
        for o in (0, .375, .75):
            m.stab(t + o, ch, .19, .12, 3800, 13, 13, 5)
        for k in range(4):
            m.bass(t + k * E8, .19, bs + (12 if k % 2 else 0) - (12 if bs > 42 else 0), .42, 640, .32, 12)
    for b in np.arange(78.0, 81.0, BEAT):
        m.kick(float(b), .78)
        if b % 1 == .5:
            m.clap(float(b), .24)
            m.ghu(float(b), .10)
        m.hat(float(b) + E8, .08, True)
        m.hat(float(b) + S16, .04, p=-.4)
        m.hat(float(b) + E8 + S16, .04, p=.4)
    m.tek(78.0, 80.75, ["ge+na", "te", "na", "te", "ge", "na", "te", "ke", "na", "te", "tin", "na", "ge+na", "ke", "te", "te"], S16, .34)
    arp(m, 78.0, 81.0, S16, [79, 86, 83, 91, 86, 83, 88, 86], .16, "kal", .6, 4, .6)
    for t, nt in ((78.0, 86), (78.375, 83), (78.75, 86), (79.0, 90), (79.5, 88), (79.75, 86), (80.0, 83), (80.375, 79), (80.75, 81)):
        m.san(t, nt, .28, 0, 1.4, 4)
        m.gl(t, nt, .20, .2, 1.2)
    m.kal(79.5, 98, .16, .3, 3)                                 # Gimbal nods


def back(m):
    m.add("hit", 81.0, boom(1.4, 46, 50, 15), .36)
    prog = [(81, 2, [45, 55, 60, 64, 71], 45), (83, 2, [44, 54, 60, 62, 69], 38), (85, 2, [43, 54, 59, 62, 69], 43), (87, 1.5, [40, 55, 59, 62, 66], 40), (88.5, 1.5, [45, 55, 60, 64, 66], 38)]
    for t, d, ch, bs in prog:
        m.pad(t, d, ch, .20, (480, 820), .5, .25, 8)
        for o, dd, tr in ((0, .34, 0), (.5, .12, 12), (.77, .18, 7), (1.0, .3, 0), (1.5, .14, 10), (1.77, .16, 11)):
            if o < d and t + o < 87:
                m.bass(t + o, dd, bs - (12 if bs > 42 else 0) + tr, .38, 420, .28, 10)
        if t < 87:
            for o in (.5, 1.27):                                # felt off-beats
                for nt in ch[2:]:
                    m.kal(t + o, nt, .13, .2, 2, .5)
    for b in np.arange(81.0, 87.0, BEAT):
        if b % 1 == 0:
            m.kick(float(b), .46)
        else:
            m.tab(float(b), "na", .26)
        m.hat(float(b) + E8 + .02, .045)
    m.tek(81.0, 86.9, ["ge", None, "te", None, "na", "ke", None, "te", "ge", "te", None, "na", "tin", None, "te", "ke"], S16, .20)
    # the swelling block whistles and looks away
    m.whistle(81.5, [(0, .16, 88, .7), (.2, .16, 91, .7), (.45, .34, 90, .75), (.9, .14, 88, .6)], .13, .4)
    m.add("bass", 81.5, fade_edges(np.sin(TAU * np.cumsum(60 + 18 * np.linspace(0, 1, ns(.9))) / SR), .05, .1), .14)
    m.tick(82.5, .30, 1500, .2)                                 # drift ring locks on
    m.gl(82.5, 79, .28, -.4, 1.2)
    m.gl(82.54, 79, .28, .4, 1.2, 45)
    m.add("hit", 82.5, boom(.8, 46, 50, 137), .30)
    m.thump(83.5, .48, 46, 60, .8, 138)                         # pulled back to size
    for p in (-.4, .4):
        m.gl(83.5, 79, .30, p, 1.4)
    m.mri(83.5, "dhi", .5)
    for i, t in enumerate((85.0, 85.5, 86.0)):                  # r1, r2, r3 fan out
        m.add("fx", t - .12, noise_sweep(.16, 1500, 6000, 1.4, 1.1, 139 + i), .12, (-.5, 0, .5)[i])
        m.gl(t, (67, 71, 74)[i], .24, (-.5, 0, .5)[i], 1.6)
        m.pz(t, (55, 59, 62)[i], .36, (-.5, 0, .5)[i], 4)
        m.mri(t, "ki", .36, (-.5, 0, .5)[i])
    m.thump(86.5, .55, 43, 60, 1.0, 142)                        # r2 seats
    m.mri(86.5, "thom", .6)
    m.gl(86.5, 79, .22)
    # 87.0 the system goes back (tape); the data does not move (one held tone, mono, perfectly still)
    tape = np.zeros((ns(1.9), 2))
    for i, nt in enumerate([79, 74, 81, 76, 83, 79, 86, 81, 88, 83, 90, 86, 91, 88, 93]):
        g = glass(nt, .9)
        e = np.repeat(g[::-1][:, None], 2, 1) * np.array([1 - .4 * (i % 2), .6 + .4 * (i % 2)])
        at = ns(.02 + i * .118) - len(e) + ns(.45)
        a0 = max(0, at)
        seg = e[a0 - at:]
        seg = seg[: len(tape) - a0]
        tape[a0:a0 + len(seg)] += seg * .30
    u = np.arange(len(tape)) / SR
    pos = np.clip(np.arange(len(tape)) + 140 * np.sin(TAU * 5.5 * u) + 60 * np.sin(TAU * 11 * u), 0, len(tape) - 1)
    tape = np.stack([np.interp(pos, np.arange(len(tape)), tape[:, c]) for c in range(2)], 1)
    tape *= (1 - .35 * (lp((np.sin(TAU * (9 + 5 * u) * u) > .4).astype(float), 200, 1)))[:, None]
    m.add("pluck", 87.0, fade_edges(tape, .02, .1), .85)
    m.add("fx", 87.0, noise_sweep(1.9, 5200, 700, 1.6, 1.2, 143, False, .8), .09)
    n = ns(2.6)
    tt = np.arange(n) / SR
    m.add("brass", 87.0, (np.sin(TAU * float(mtof(62)) * tt) + .4 * np.sin(TAU * float(mtof(50)) * tt)) * np.minimum(1, tt / .2) * np.clip((2.6 - tt) / .5, 0, 1), .20)
    for b in np.arange(87.0, 89.5, BEAT):
        m.kick(float(b), .28, "deep")
        m.tick(float(b), .07, 1700)
    m.gl(88.9, 74, .20)                                         # data doesn't
    m.gl(89.5, 79, .18)
    m.riser(88.7, 90.0, .24, 144, 250, 8000)
    for i in range(8):
        m.tab(89.5 + i * .0625, "na" if i % 2 else "te", .20 + .045 * i, -.3 + .08 * i)
    m.revcym(89.97, .9, .28, 145)


def highlights(m):
    m.add("hit", 90.0, boom(1.6, 36.7, 80, 20), .66)
    m.add("fx", 90.0, wash(2.4, 146), .24)
    prog = [([55, 59, 62, 67, 74], 31), ([54, 57, 62, 66, 74], 38), ([52, 59, 64, 67, 71], 40), ([48, 55, 60, 64, 74], 36),
            ([55, 59, 62, 67, 74], 31), ([54, 57, 62, 69, 74], 38), ([48, 60, 64, 67, 74], 36)]
    arps = ([79, 83, 86, 91], [78, 81, 86, 90], [76, 79, 83, 88], [76, 79, 84, 91])
    for i, (ch, bs) in enumerate(prog):
        t = 90 + 2 * i
        m.pad(t, 2.0, ch, .22, (1000, 1600), .4, .05, 11)
        for o in (0, .375, .75, 1.25, 1.625):
            m.stab(t + o, ch, .15, .10, 3900, 13, 14, 5)
        for k in range(8):
            m.bass(t + k * E8, .19, bs + (12 if k % 2 else 0), .40, 660, .33, 12)
        a = arps[{31: 0, 38: 1, 40: 2, 36: 3}[bs]]
        arp(m, t, t + 2, S16, [a[0], a[2], a[1], a[3], a[2], a[1], a[3], a[2]], .12, "kal", .6, 4, .5)
        arp(m, t, t + 2, E8, [a[3], a[1], a[2], a[0]], .12, "san", .7, 4, .9, 4)
    hook_line = [(0, 86), (.375, 88), (.75, 91), (1.25, 90), (1.5, 86), (1.75, 83)]
    for b in (90, 94, 98, 102):
        for o, nt in hook_line:
            if b + o < 103.2:
                m.gl(b + o, nt, .22, .15, 1.2)
                m.gl(b + o, nt - 12, .14, -.15, 1.2)
    for b in np.arange(90.0, 104.0, BEAT):
        m.kick(float(b), .78)
        if b % 1 == .5:
            m.clap(float(b), .22)
            m.ghu(float(b), .10, .2)
        m.hat(float(b) + E8, .075, True)
        m.hat(float(b) + S16, .04, p=-.4)
        m.hat(float(b) + E8 + S16, .04, p=.4)
    m.tek(90.0, 103.5, ["ge+na", "te", "na", "te", "ge", "na", "te", "ke", "na", "te", "tin", "na", "ge+na", "ke", "te", "te"], S16, .32, "tab",
          [1, .5, .8, .5, .9, .7, .5, .6])
    m.tek(90.0, 103.5, [None, None, "ta", None, None, "ki", None, "ta"], S16, .18, "mri")
    for i, t in enumerate((93.0, 95.5, 98.5, 101.0)):           # whips; the landing half a second later
        m.whip(t, .40, .22, .5, 150 + 2 * i, (-.5, .5)[i % 2])
        m.add("hit", t, boom(.8, 43, 80, 160 + i), .42)
        m.add("perc", t, tabla("ge"), .6)
        m.add("top", t, clap(i), .26)
        m.bell(t + .5, (86, 91, 83, 90)[i], .11)
        m.add("hit", t + .5, boom(.8, 46, 60, 164 + i), .34)
        m.add("fx", t + .5, wash(1.0, 170 + i), .14)
    for i, t in enumerate((101.5, 102.0)):                      # stamps
        m.thump(t, .55, 43, 70, .7, 174 + i)
        m.add("perc", t, mridangam("dhi"), .7)
    # 102.5 the whole wall
    m.kick(102.5, 1.0, "hard")
    m.add("hit", 102.5, boom(1.8, 36.7, 90, 176), .70)
    m.add("fx", 102.5, wash(2.0, 177), .30)
    m.stab(102.5, [48, 55, 60, 64, 67, 74, 79], .32, .5, 5200, 14, 4)
    for i in range(12):
        m.mri(103.25 + i * .0625, "ta" if i % 2 else "dhi", .16 + .035 * i, -.4 + .07 * i)
    m.riser(102.9, 104.0, .22, 178, 260, 8500)
    m.revcym(103.97, 1.0, .24, 179)


def close(m):
    # 104: the hook's street, calm now; the same riff at half speed
    m.add("hit", 104.0, boom(2.4, 36.7, 60, 22), .56)
    m.add("fx", 104.0, wash(3.0, 180), .16)
    m.pad(104.0, 2.5, [43, 50, 55, 62, 64], .30, (520, 900), .6, .1, 10)
    m.brass(104.0, 2.3, [31, 38, 43], .22, 1.0, .5, (160, 620))
    riff = [31, 31, 43, 31, 34 + 1, 31, 43, 38]
    for i in range(10):
        m.bass(104.0 + i * E8, .20, riff[i % 8] + 12 - (12 if i % 4 == 0 else 0), .32, 320, .22, 9)
    for b in np.arange(104.0, 108.4, BEAT):
        m.kick(float(b), .38, "deep")
        m.hat(float(b) + E8, .035, True)
    m.tek(104.0, 106.5, ["ge", None, "te", None, "na", None, "ke", "te"], S16, .18)
    for t, nt in ((104.5, 67), (105.0, 71), (105.5, 74), (106.0, 79)):      # the pulses again, in tune this time
        m.gl(t, nt, .26, -.3, 1.6)
        m.gl(t, nt + 12, .12, .3, 1.4)
    crane(m, 106.5, 108.5, .95, True)
    m.add("fx", 108.5, wash(1.6, 181), .18)
    m.add("hit", 108.5, boom(1.2, 49, 40, 182), .30)
    m.pad(108.5, .48, [50, 57, 64, 71, 78], .30, (1200, 1800), .12, .02)
    m.flams(109.0, 79, .20, ((.5, .08, 42), (.25, .06, 30)), False)          # still slightly out of register
    # See. Review. Run.
    for i, (t, ch, bs) in enumerate(((109.0, [48, 55, 60, 64, 67, 74], 36), (109.5, [50, 57, 62, 66, 69, 76], 38), (110.0, [52, 59, 64, 69, 71, 78], 40))):
        m.acc(t, ch, .34 + .03 * i, bs, .9, .26, .22, .44)
        m.gl(t, ch[-1] + 5 + (i == 0), .24, 0, 1.0)
    m.add("fx", 110.0, wash(1.0, 184), .16)
    # breath: two halves apart
    m.pair(110.45, 111.0, 67, 60, .13, att=.08)
    m.gl(110.5, 79, .20, -.55, .8)
    m.gl(110.56, 79, .20, .55, .8, 34)
    m.revcym(110.98, .7, .38, 185)
    hit(m, 111.0, .92, 1.5, final=True)


def hit(m, t, g, dur, final=False, big=False):
    """Register: both halves become one note. Wide, open fifths, warm below and clear above."""
    m.kick(t, 1.0, "deep")
    m.add("hit", t, boom(3.6 if not final else 2.4, 36.7, 95, 30), 1.0 * g)
    m.add("hit", t, boom(1.6, 73.4, 60, 31), .34 * g)
    m.add("fx", t, wash(4.0 if not final else 2.6, 32), .36 * g)
    m.add("fx", t, noise_sweep(1.8, 9000, 500, .8, .6, 33, False, 1.6), .16 * g)
    m.add("perc", t, mridangam("thom"), .8 * g)
    m.add("perc", t, tabla("ge"), .8 * g)
    m.add("perc", t, mridangam("nam"), .5 * g, .2)
    m.tick(t, .30 * g, 1100)
    if big:
        m.kick(t, .6, "hard")
        m.add("hit", t, boom(2.4, 49, 140, 35), .55 * g)
        m.add("top", t, clap(3), .34)
    rel = 1.6 if not final else 1.2
    n = ns(dur + rel)
    tt = np.arange(n) / SR
    x = np.zeros((n, 2))
    for i, nt in enumerate((31, 43, 50, 57, 62, 64, 67, 71, 74, 78)):
        x += supersaw(mtof(nt), n, ("hit", i, t), 7, 10, 1.0) * (1.0 if nt < 66 else .7)
    cut = 420 + 6800 * np.exp(-tt * 1.4) + 350 * np.sin(TAU * .25 * tt)
    x = svf(x, cut, .75) / 3
    tailc = np.clip((dur + rel - tt) / (rel + .4 if not final else 2.2), 0, 1) ** 1.4
    m.add("pad", t, x * (np.minimum(1, tt / .003) * (.42 + .58 * np.exp(-tt * 1.3)) * tailc)[:, None], .90 * g)
    m.brass(t, dur * .7, [43, 50, 55, 62], .42 * g, .01, 1.0, (300, 2600))
    h = np.zeros((n, 2))
    for i, nt in enumerate((67, 74, 81, 86)):                   # choir-like halo in fifths and fourths
        h += supersaw(mtof(nt), n, ("choir", i, t), 5, 14, 1.0, 1 + .004 * np.sin(TAU * 4.8 * tt + i))
    h = .9 * svf(h, 700, 3, "bp") + .5 * svf(h, 1150, 4, "bp") + .14 * svf(h, 2700, 4, "bp")
    m.add("pad", t, h * (np.minimum(1, tt / .4) * np.exp(-tt * .6) * tailc)[:, None], .30 * g)
    m.sub(t, dur + .4, 31, .34 * g, .004, 1.2)
    for p in (-.4, .4):                                         # the two voices, now one
        m.gl(t, 79, .42 * g, p, 2.8)
        m.gl(t, 91, .20 * g, p, 2.4)
    for i, nt in enumerate((55, 62, 69, 74, 81, 86, 91)):
        m.san(t + i * .010, nt, .24 * g, -.6 + .2 * i, 2.4, 4)
    m.bell(t, 79, .18 * g)
    m.bell(t, 91, .12 * g)
    m.shimmer(t, t + (1.6 if final else 2.6), [86, 93, 98], .06 * g, False, 1.0 if final else 1.4)
    m.add("drone", t, tanpura(31, 5.0 if not final else 2.8, .985), .6 * g)


def freeze_pad(x, at, dur, seed=0):
    """Spectral freeze: hold the sound of one instant as a shimmering still frame."""
    w = ns(.35)
    seg = x[ns(at) - w:ns(at)] * np.hanning(w)[:, None]
    nfft = 1 << 15
    r = rng_for("freeze", seed)
    n = ns(dur)
    out = np.zeros((n + nfft, 2))
    hop = nfft // 4
    mag = np.abs(np.fft.rfft(seg, nfft, axis=0))
    f = np.fft.rfftfreq(nfft, 1 / SR)
    mag *= ((f > 160) * (1 / (1 + (f / 2600) ** 2)))[:, None]
    for i in range(0, n, hop):
        ph = np.exp(1j * TAU * r.random(mag.shape))
        out[i:i + nfft] += np.fft.irfft(mag * ph, axis=0) * np.hanning(nfft)[:, None]
    out = out[nfft // 2: nfft // 2 + n]
    return out / np.max(np.abs(out))


def rewind(x, src0, src1, dur):
    """Tape rewind: the hook itself, reversed, speed easing in then slamming to rest at the end."""
    seg = x[ns(src0):ns(src1)][::-1]
    n = ns(dur)
    u = np.linspace(0, 1, n)
    speed = .35 + 1.3 * np.sin(np.pi * np.clip(u * 1.02, 0, 1)) ** .7 + .5 * u
    pos = np.cumsum(speed)
    pos = pos / pos[-1] * (len(seg) - 2)
    out = np.stack([np.interp(pos, np.arange(len(seg)), seg[:, c]) for c in range(2)], 1)
    flutter = 1 - .22 * (np.sin(TAU * np.cumsum(9 + 16 * u) / SR) > .55)
    flutter = lp(flutter, 300, 1)
    out *= flutter[:, None]
    out = hp(out, 120) * (.55 + .45 * u)[:, None]
    return fade_edges(out, .02, .02)


def arp(m, t0, t1, step, notes, g, inst="kal", width=.5, accent=4, dur=.9, vel=3):
    i = 0
    t = t0
    while t < t1 - 1e-6:
        nt = notes[i % len(notes)]
        if nt:
            gg = g * (1.25 if i % accent == 0 else .85)
            p = width * (1 if i % 2 else -1)
            if inst == "kal":
                m.kal(t, nt, gg, p, vel, dur)
            else:
                m.san(t, nt, gg, p, dur, vel)
        i += 1
        t = t0 + i * step


# ================================================================ master

def automation(points):
    ts, vs = zip(*points)
    return np.interp(np.arange(N) / SR, ts, vs)


def master(x):
    x = hp(x, 26, 2)
    # wider top, mono bottom, and a gentle mid-channel pocket where speech lives
    mid, side = (x[:, 0] + x[:, 1]) / 2, (x[:, 0] - x[:, 1]) / 2
    side = hp(side, 150, 2)
    side = shelf(side, 3500, 1.8)
    mid = peq(mid, 2300, -2.2, .7)
    mid = peq(mid, 420, -1.2, .9)
    x = np.stack([mid + side, mid - side], 1)
    x = shelf(x, 5500, 2.8)
    x = shelf(x, 75, -0.8, "low")
    x /= db(lufs(x) + 17)                                      # known level into the glue stage
    x = compress(x, -16, 1.6, .03, .22)
    x = np.tanh(x * 1.18) / 1.18                               # gentle saturation
    for _ in range(4):                                         # converge on -16 LUFS under the ceiling
        x = limit(x * db(-16.0 - lufs(x)), -2.0)
    x[-ns(.6):] *= (np.cos(np.linspace(0, np.pi, ns(.6))) * .5 + .5)[:, None]
    tp = 20 * np.log10(true_peak(x))
    if tp > -1.7:
        x *= db(-1.7 - tp)
    return x


def build(stem_dir=None):
    hk = hook()
    m = compose()
    out = m.render()[:N]

    # hook, hard cut at 5.0 (6 ms), a faint still frame under the sub drone, then the rewind
    cut = ns(5.0)
    e = np.ones(cut)
    e[-ns(.006):] = np.linspace(1, 0, ns(.006))
    fz = freeze_pad(hk, 4.95, 1.6, 1)
    ft = np.arange(len(fz)) / SR
    fz *= (np.minimum(1, ft / .03) * np.exp(-ft * .9) * np.clip((1.5 - ft) / .3, 0, 1))[:, None]
    out[:cut] += hk[:cut] * e[:, None]
    out[cut:cut + len(fz)] += fz * .07
    rw = rewind(hk, 1.0, 5.0, 1.985)
    i = ns(6.5)
    out[i:i + len(rw)] += rw * .60
    sweep = noise_sweep(1.95, 6500, 350, 1.3, 1.2, 43, True, .6)
    out[i:i + len(sweep)] += sweep * .07

    # scene-level balance (dB): the arc, and room for the voice
    lvl = automation([(0, -1.5), (3.4, -.5), (3.99, -1), (4.0, 1), (4.99, 0), (5.0, 0), (9, -1), (10.4, 1), (10.6, -.5), (13, -.5), (13.2, -1), (23, -1),
                      (25.4, .5), (27, -1.5), (27.9, -1), (28, .5), (30.5, -2), (30.6, -6), (30.97, -7), (31, 3.0), (32.5, 1.5), (34.5, -.5), (35, -.5), (45, -.5), (53.4, -.5),
                      (53.5, 0), (55.95, 0), (56, 1.5), (56.5, 0), (58.4, 0), (58.5, 0), (67, 0), (70, -1.5), (71.9, -2.5), (71.99, -3), (72, 4.5),
                      (73, 1.5), (73.5, 0), (77.9, .3), (78, 1.6), (80.8, 1), (81, -.5), (89.5, -.5), (90, .8), (103.9, .8), (104, -.5), (106.5, -.5),
                      (108.4, .6), (109, .5), (110.4, 0), (110.95, -2), (111, 3.0), (112.5, 1.5), (114, 1)])
    air = np.interp(np.arange(N) / SR, (77.9, 78, 80.9, 81.2, 89.9, 90, 103.8, 104.2), (0, .6, .6, 0, 0, 1, 1, 0))[:, None]
    out += (shelf(out, 2600, 2.6) - out) * air                # the highlights are the brightest stretch
    out *= db(lvl)[:, None]
    res = master(out)
    if stem_dir:
        d = Path(stem_dir)
        d.mkdir(parents=True, exist_ok=True)
        for k, v in m.stems.items():
            write_wav(d / f"{k}.wav", np.clip(v[:N] * .5, -1, 1))
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "assets/bgm/score.wav"))
    ap.add_argument("--stems")
    a = ap.parse_args()
    x = build(a.stems)
    assert x.shape == (N, 2) and np.isfinite(x).all()
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    write_wav(a.out, x)
    print(f"{a.out}: {len(x) / SR:.3f}s  {lufs(x):.2f} LUFS  {20 * np.log10(true_peak(x)):.2f} dBTP")


if __name__ == "__main__":
    main()
