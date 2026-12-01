"""Deterministic synthesis toolkit used by score.py (numpy + scipy + numba only).

Everything here is generated from maths: no samples, no presets, no network.
"""
import functools
import zlib

import numpy as np
from numba import njit
from scipy import signal

SR = 48000
TAU = 2 * np.pi


def rng_for(*key):
    """A reproducible generator derived from its arguments."""
    return np.random.default_rng(zlib.crc32(repr(key).encode()))


def mtof(m):
    return 440.0 * 2 ** ((np.asarray(m, float) - 69) / 12)


def db(x):
    return 10 ** (x / 20)


def ns(seconds):
    return int(round(seconds * SR))


def tvec(seconds):
    return np.arange(ns(seconds)) / SR


# ---------------------------------------------------------------- filters

@njit(cache=True)
def _svf(x, fc, q, sr, mode):
    """Zero-delay state variable filter with per-sample cutoff. mode 0 LP, 1 BP, 2 HP."""
    out = np.empty_like(x)
    ic1 = 0.0
    ic2 = 0.0
    k = 1.0 / q
    for i in range(x.shape[0]):
        f = fc[i]
        if f > sr * 0.45:
            f = sr * 0.45
        if f < 20.0:
            f = 20.0
        g = np.tan(np.pi * f / sr)
        a1 = 1.0 / (1.0 + g * (g + k))
        a2 = g * a1
        a3 = g * a2
        v3 = x[i] - ic2
        v1 = a1 * ic1 + a2 * v3
        v2 = ic2 + a2 * ic1 + a3 * v3
        ic1 = 2 * v1 - ic1
        ic2 = 2 * v2 - ic2
        if mode == 0:
            out[i] = v2
        elif mode == 1:
            out[i] = v1 * k
        else:
            out[i] = x[i] - k * v1 - v2
    return out


def svf(x, fc, q=0.707, mode="lp"):
    m = {"lp": 0, "bp": 1, "hp": 2}[mode]
    fc = np.broadcast_to(np.asarray(fc, float), (x.shape[0],)).copy()
    if x.ndim == 1:
        return _svf(x.astype(np.float64).copy(), fc, q, SR, m)
    return np.stack([_svf(x[:, c].astype(np.float64).copy(), fc, q, SR, m) for c in range(x.shape[1])], 1)


@functools.lru_cache(maxsize=256)
def _butter(order, fc, kind):
    return signal.butter(order, fc, kind, fs=SR, output="sos")


def lp(x, fc, order=2):
    return signal.sosfilt(_butter(order, float(fc), "lowpass"), x, axis=0)


def hp(x, fc, order=2):
    return signal.sosfilt(_butter(order, float(fc), "highpass"), x, axis=0)


def bp(x, lo, hi, order=2):
    return signal.sosfilt(_butter(order, (float(lo), float(hi)), "bandpass"), x, axis=0)


def peq(x, f0, gain_db, q=1.0):
    """RBJ peaking EQ."""
    a = 10 ** (gain_db / 40)
    w = TAU * f0 / SR
    al = np.sin(w) / (2 * q)
    b = [1 + al * a, -2 * np.cos(w), 1 - al * a]
    d = [1 + al / a, -2 * np.cos(w), 1 - al / a]
    return signal.lfilter(np.array(b) / d[0], np.array(d) / d[0], x, axis=0)


def shelf(x, f0, gain_db, kind="high"):
    """RBJ shelf (slope 0.7)."""
    a = 10 ** (gain_db / 40)
    w = TAU * f0 / SR
    c, s = np.cos(w), np.sin(w)
    al = s / 2 * np.sqrt((a + 1 / a) * (1 / 0.7 - 1) + 2)
    r = 2 * np.sqrt(a) * al
    if kind == "high":
        b = [a * ((a + 1) + (a - 1) * c + r), -2 * a * ((a - 1) + (a + 1) * c), a * ((a + 1) + (a - 1) * c - r)]
        d = [(a + 1) - (a - 1) * c + r, 2 * ((a - 1) - (a + 1) * c), (a + 1) - (a - 1) * c - r]
    else:
        b = [a * ((a + 1) - (a - 1) * c + r), 2 * a * ((a - 1) - (a + 1) * c), a * ((a + 1) - (a - 1) * c - r)]
        d = [(a + 1) + (a - 1) * c + r, -2 * ((a - 1) + (a + 1) * c), (a + 1) + (a - 1) * c - r]
    return signal.lfilter(np.array(b) / d[0], np.array(d) / d[0], x, axis=0)


# ------------------------------------------------------------ oscillators

def _blep(ph, dt):
    out = np.zeros_like(ph)
    m = ph < dt
    t = ph[m] / dt[m]
    out[m] = 2 * t - t * t - 1
    m = ph > 1 - dt
    t = (ph[m] - 1) / dt[m]
    out[m] = t * t + 2 * t + 1
    return out


def saw(freq, n, phase=0.0):
    f = np.broadcast_to(np.asarray(freq, float), (n,))
    dt = f / SR
    ph = (phase + np.cumsum(dt)) % 1.0
    return 2 * ph - 1 - _blep(ph, dt)


def sine(freq, n, phase=0.0):
    f = np.broadcast_to(np.asarray(freq, float), (n,))
    return np.sin(TAU * (phase + np.cumsum(f) / SR))


def drift(n, seed, rate=0.4, amount=0.0012):
    """Slow analogue-style pitch wander, multiplicative."""
    r = rng_for("drift", seed)
    k = max(4, int(n / SR * rate) + 4)
    pts = r.standard_normal(k)
    x = np.linspace(0, k - 1, n)
    return 1 + amount * np.interp(x, np.arange(k), pts)


def supersaw(freq, n, seed=0, voices=7, spread=11.0, width=0.9, glide=None):
    """Stereo detuned stack. spread is in cents; glide an optional freq multiplier curve."""
    r = rng_for("ss", seed, round(float(freq), 2))
    out = np.zeros((n, 2))
    for i in range(voices):
        pos = 0 if voices == 1 else 2 * i / (voices - 1) - 1
        f = freq * 2 ** (pos * spread / 1200) * drift(n, (seed, i, int(freq)))
        if glide is not None:
            f = f * glide
        s = saw(f, n, r.random()) * (1.0 - 0.35 * abs(pos))
        p = pos * width * (1 if i % 2 else -1)
        out[:, 0] += s * np.sqrt((1 - p) / 2)
        out[:, 1] += s * np.sqrt((1 + p) / 2)
    return out / np.sqrt(voices)


def adsr(n, a, d, s, r, hold=None):
    """Envelope of total length n; release occupies the final r seconds (unless hold given)."""
    t = np.arange(n) / SR
    dur = n / SR
    rel = dur - r if hold is None else hold
    env = np.where(t < a, 0.5 - 0.5 * np.cos(np.pi * np.minimum(t / max(a, 1e-5), 1)),
                   s + (1 - s) * np.exp(-(t - a) / max(d, 1e-4) * 3))
    at_rel = np.interp(rel, t, env)
    m = t > rel
    env[m] = at_rel * np.maximum(0, 1 - (t[m] - rel) / max(dur - rel, 1e-4)) ** 1.6
    return env


def pan(x, p):
    if x.ndim == 2:
        return x * np.array([np.sqrt(min(1, 1 - p)), np.sqrt(min(1, 1 + p))])
    return np.stack([x * np.sqrt((1 - p) / 2), x * np.sqrt((1 + p) / 2)], 1) * 1.2


def fade_edges(x, a=0.002, r=0.01):
    n = x.shape[0]
    e = np.ones(n)
    na, nr = min(ns(a), n // 2), min(ns(r), n // 2)
    if na:
        e[:na] = np.linspace(0, 1, na)
    if nr:
        e[-nr:] *= np.linspace(1, 0, nr)
    return x * (e[:, None] if x.ndim == 2 else e)


# ----------------------------------------------------- Indian instruments

@functools.lru_cache(maxsize=128)
def tanpura(midi, dur=3.2, bright=1.0):
    """Plucked drone string with a jawari-style overtone cascade: upper partials bloom late."""
    n = ns(dur)
    t = np.arange(n) / SR
    f0 = float(mtof(midi))
    out = np.zeros((n, 2))
    r = rng_for("tanpura", midi)
    for det, side in ((-0.9, -0.5), (0.8, 0.5)):
        base = f0 * 2 ** (det / 1200)
        for k in range(1, 42):
            f = base * k * (1 + 0.000012 * k * k)
            if f > 9000:
                break
            tp = 0.02 + 0.045 * k ** 0.72                     # when this partial blooms
            w = 0.10 + 0.035 * k
            dec = np.exp(-t * (0.55 + 0.11 * k))
            bloom = 0.30 + 1.5 * np.exp(-((t - tp) / w) ** 2)
            amp = bright ** (k - 1) / k ** 0.85
            s = amp * dec * bloom * np.sin(TAU * f * t + r.random() * TAU)
            out[:, 0] += s * (1 - side) / 2
            out[:, 1] += s * (1 + side) / 2
    out *= np.minimum(1, t / 0.006)[:, None]
    out = fade_edges(out, 0.001, 0.35)
    return out / np.max(np.abs(out))


@functools.lru_cache(maxsize=512)
def santoor(midi, dur=1.6, vel=3):
    """Hammered strings: three slightly detuned courses, inharmonic partials, hammer tick."""
    n = ns(dur)
    t = np.arange(n) / SR
    f0 = float(mtof(midi))
    r = rng_for("santoor", midi, vel)
    hard = vel / 5
    out = np.zeros((n, 2))
    for j, det in enumerate((-3.2, 0.4, 3.6)):
        base = f0 * 2 ** (det / 1200)
        p = (j - 1) * 0.55
        for k in range(1, 18):
            f = base * k * np.sqrt(1 + 0.00035 * k * k)
            if f > 13000:
                break
            strike = abs(np.sin(np.pi * k * 0.118))            # hammer position comb
            amp = strike / k ** (1.55 - 0.45 * hard)
            s = amp * np.exp(-t * (1.7 + 0.55 * k + f0 / 420)) * np.sin(TAU * f * t + r.random() * TAU)
            out[:, 0] += s * (1 - p) / 2
            out[:, 1] += s * (1 + p) / 2
    out /= np.max(np.abs(out))
    tick = bp(r.standard_normal(n), 1800, 6500) * np.exp(-t * 420) * 0.10 * (0.5 + hard)
    out += tick[:, None]
    out *= np.minimum(1, t / 0.0007)[:, None]
    return fade_edges(out, 0.0003, 0.12)


@functools.lru_cache(maxsize=512)
def kalimba(midi, dur=0.9, tone=3):
    """Soft FM pluck used for the 'how it works' pulse."""
    n = ns(dur)
    t = np.arange(n) / SR
    f = float(mtof(midi))
    idx = (0.35 + 0.25 * tone) * np.exp(-t * 16)
    car = np.sin(TAU * f * t + idx * np.sin(TAU * f * 3.006 * t))
    body = car * np.exp(-t * 5.2) + 0.28 * np.sin(TAU * 2 * f * 1.002 * t) * np.exp(-t * 9)
    body += 0.10 * np.sin(TAU * 5.42 * f * t) * np.exp(-t * 34)
    body *= np.minimum(1, t / 0.0015)
    return fade_edges(body, 0.0003, 0.08) * 0.8


@functools.lru_cache(maxsize=128)
def bell(midi, dur=3.0):
    n = ns(dur)
    t = np.arange(n) / SR
    f = float(mtof(midi))
    out = np.zeros((n, 2))
    r = rng_for("bell", midi)
    for k, a, d in ((0.5, .22, 1.3), (1, 1, 1.5), (2.0, .55, 2.2), (2.76, .28, 3.6), (4.07, .18, 4.8), (5.4, .13, 6.5), (8.2, .05, 9)):
        for side in (-1, 1):
            s = a * np.exp(-t * d) * np.sin(TAU * f * k * (1 + side * 0.0007) * t + r.random() * TAU)
            out[:, 0 if side < 0 else 1] += s
    out *= np.minimum(1, t / 0.002)[:, None]
    return fade_edges(out, 0.0003, 0.4) / np.max(np.abs(out))


def flute(notes, vib=0.0065, seed=0, breath=0.10):
    """Bansuri-like line. notes: list of (start, dur, midi, amp) with meend glides between them.
    Returns (signal, total seconds)."""
    total = max(s + d for s, d, _, _ in notes) + 0.45
    n = ns(total)
    t = np.arange(n) / SR
    pitch = np.full(n, float(notes[0][2]))
    amp = np.zeros(n)
    for s, d, m, a in notes:
        i0, i1 = ns(s), min(n, ns(s + d + 0.02))
        pitch[i0:] = m
        seg = np.arange(i1 - i0) / SR
        e = np.minimum(1, seg / 0.07) * np.minimum(1, np.maximum(0, (d + 0.02 - seg) / 0.09))
        swell = 0.82 + 0.18 * np.sin(np.pi * np.clip(seg / d, 0, 1))
        amp[i0:i1] = np.maximum(amp[i0:i1], a * e * swell)
    # meend: smooth pitch steps over about 70 ms
    pitch = signal.filtfilt(*signal.butter(2, 5.0, fs=SR), pitch)
    amp = signal.filtfilt(*signal.butter(1, 18, fs=SR), amp)
    vdepth = vib * np.clip(signal.filtfilt(*signal.butter(1, 1.2, fs=SR), (amp > 0.05).astype(float)), 0, 1)
    f = mtof(pitch) * (1 + vdepth * np.sin(TAU * 5.1 * t + 0.4 * np.sin(TAU * 0.7 * t)))
    ph = TAU * np.cumsum(f) / SR
    tone = np.sin(ph) + 0.36 * amp * np.sin(2 * ph + .4) + 0.13 * amp * np.sin(3 * ph + 1.1) + 0.04 * np.sin(4 * ph)
    r = rng_for("flute", seed)
    noise = r.standard_normal(n)
    air = svf(noise, f * 1.02, 6.0, "bp") * 1.6 + bp(noise, 2500, 7000) * 0.22
    out = amp * (tone + breath * air)
    return out * 0.6, total


# ------------------------------------------------------------ percussion

def _membrane(dur, partials, seed, pitch_env=None):
    n = ns(dur)
    t = np.arange(n) / SR
    r = rng_for("mem", seed, dur)
    out = np.zeros(n)
    warp = np.ones(n) if pitch_env is None else pitch_env(t)
    for f, a, d in partials:
        ph = TAU * np.cumsum(f * warp) / SR
        out += a * np.exp(-t * d) * np.sin(ph + r.random() * 0.6)
    return out, t, r


@functools.lru_cache(maxsize=256)
def tabla(stroke, sa=293.66, var=0):
    """Dayan is tuned to sa; bayan bends like a heel-pressed bass drum."""
    tw = 1 + (rng_for("tv", stroke, var).random() - .5) * 0.004
    f = sa * tw
    if stroke in ("na", "ta"):
        x, t, r = _membrane(0.42, [(f, .10, 22), (2 * f, .85, 13), (3 * f, .75, 15), (4.02 * f, .42, 22), (5.05 * f, .22, 34)], ("na", var))
        x += bp(r.standard_normal(len(t)), 2200, 8000) * np.exp(-t * 230) * .55
    elif stroke == "tin":
        x, t, r = _membrane(0.5, [(f, .9, 9), (2 * f, .55, 12), (3 * f, .28, 18)], ("tin", var))
        x += bp(r.standard_normal(len(t)), 1500, 5000) * np.exp(-t * 300) * .25
    elif stroke == "tun":
        x, t, r = _membrane(0.8, [(f, 1.0, 5.5), (2 * f, .25, 10), (3 * f, .12, 16)], ("tun", var))
        x += bp(r.standard_normal(len(t)), 900, 3500) * np.exp(-t * 260) * .2
    elif stroke in ("te", "ke"):
        lo, hi = (900, 3600) if stroke == "te" else (380, 1500)
        n = ns(0.14)
        t = np.arange(n) / SR
        r = rng_for("te", stroke, var)
        x = bp(r.standard_normal(n), lo, hi) * np.exp(-t * 62) * 1.3 + .4 * np.sin(TAU * (lo * .55) * t) * np.exp(-t * 80)
    elif stroke == "ge":
        bend = lambda t: 1 + 0.42 * (1 - np.exp(-t * 11)) - 0.25 * np.exp(-t * 45) * 0 + 0.9 * np.exp(-t * 120)
        x, t, r = _membrane(0.62, [(74 * tw, 1.0, 6.0), (148 * tw, .26, 12), (222 * tw, .10, 18)], ("ge", var), bend)
        x += lp(r.standard_normal(len(t)), 900) * np.exp(-t * 130) * .5
    else:
        raise ValueError(stroke)
    x = np.tanh(x * 1.35)
    return fade_edges(x / np.max(np.abs(x)), 0.0003, 0.03)


@functools.lru_cache(maxsize=256)
def mridangam(stroke, sa=220.0, var=0):
    tw = 1 + (rng_for("mv", stroke, var).random() - .5) * 0.005
    f = sa * tw
    if stroke == "ta":
        x, t, r = _membrane(0.2, [(f * 2.0, .35, 30), (f * 3.02, .7, 34), (f * 4.6, .55, 46), (f * 6.1, .3, 60)], ("mta", var))
        x += bp(r.standard_normal(len(t)), 1700, 7500) * np.exp(-t * 150) * .9
    elif stroke == "dhi":
        x, t, r = _membrane(0.45, [(f, .45, 12), (f * 2, .9, 12), (f * 3, .3, 18)], ("mdhi", var))
        x += bp(r.standard_normal(len(t)), 1200, 5200) * np.exp(-t * 210) * .4
    elif stroke == "nam":
        x, t, r = _membrane(0.5, [(f * 2, .8, 9), (f * 3, .55, 11), (f * 4.0, .35, 15)], ("mnam", var))
        x += bp(r.standard_normal(len(t)), 2500, 9000) * np.exp(-t * 260) * .5
    elif stroke == "thom":
        x, t, r = _membrane(0.5, [(82 * tw, 1, 8), (164 * tw, .3, 16), (246 * tw, .12, 24)], ("mthom", var),
                            lambda t: 1 + 0.75 * np.exp(-t * 55))
        x += lp(r.standard_normal(len(t)), 1500) * np.exp(-t * 160) * .55
    elif stroke == "ki":
        n = ns(0.1)
        t = np.arange(n) / SR
        x = bp(rng_for("ki", var).standard_normal(n), 600, 2600) * np.exp(-t * 85)
    else:
        raise ValueError(stroke)
    x = np.tanh(x * 1.5)
    return fade_edges(x / np.max(np.abs(x)), 0.0003, 0.02)


@functools.lru_cache(maxsize=64)
def ghungroo(var=0, dur=0.22):
    """Ankle-bell jingle: a cluster of tiny high resonances."""
    n = ns(dur)
    t = np.arange(n) / SR
    r = rng_for("gh", var)
    out = np.zeros((n, 2))
    for _ in range(16):
        f = r.uniform(4200, 11000)
        d = r.uniform(18, 55)
        o = r.uniform(0, 0.03)
        s = np.where(t > o, np.exp(-(t - o) * d) * np.sin(TAU * f * (t - o)), 0) * r.uniform(.3, 1)
        p = r.uniform(-.8, .8)
        out += pan(s, p)
    return fade_edges(out / np.max(np.abs(out)), 0.0005, 0.02)


@functools.lru_cache(maxsize=16)
def kick(kind="soft"):
    n = ns(0.42)
    t = np.arange(n) / SR
    top, dec, click = {"soft": (90, 8.5, .18), "hard": (150, 8.0, .42), "deep": (70, 6.0, .10)}[kind]
    f = 47 + top * np.exp(-t * 42) + 240 * np.exp(-t * 260) * (kind == "hard")
    x = np.sin(TAU * np.cumsum(f) / SR) * np.exp(-t * dec) * np.minimum(1, (0.42 - t) / 0.08)
    x += bp(rng_for("kick", kind).standard_normal(n), 1500, 6000) * np.exp(-t * 380) * click
    x = np.tanh(x * 1.9) / np.tanh(1.9)
    return fade_edges(x, 0.0005, 0.02)


@functools.lru_cache(maxsize=16)
def clap(var=0):
    n = ns(0.32)
    t = np.arange(n) / SR
    r = rng_for("clap", var)
    out = np.zeros((n, 2))
    for c in range(2):
        z = bp(r.standard_normal(n), 900, 5200)
        e = np.zeros(n)
        for o in (0, .011 + .002 * c, .023):
            e += np.where(t >= o, np.exp(-(t - o) * 150), 0) * .5
        e += np.where(t >= .03, np.exp(-(t - .03) * 17), 0) * .5
        out[:, c] = z * e
    return fade_edges(out / np.max(np.abs(out)), 0.0003, 0.03)


@functools.lru_cache(maxsize=32)
def hat(var=0, open_=False):
    dur = 0.28 if open_ else 0.075
    n = ns(dur)
    t = np.arange(n) / SR
    r = rng_for("hat", var, open_)
    z = hp(r.standard_normal(n), 7200, 4) * np.exp(-t * (14 if open_ else 62))
    return fade_edges(z / np.max(np.abs(z)), 0.0008, 0.015)


def noise_sweep(dur, f0, f1, q=1.1, curve=2.0, seed=0, rise=True, power=2.2):
    """Stereo band-swept noise, for risers (rise) or downlifters."""
    n = ns(dur)
    x = np.linspace(0, 1, n)
    fc = f0 * (f1 / f0) ** (x ** (1 / curve) if not rise else x ** curve)
    r = rng_for("sweep", seed)
    z = np.stack([svf(r.standard_normal(n), fc, q, "bp") for _ in range(2)], 1)
    env = x ** power if rise else (1 - x) ** power
    z = z * env[:, None]
    return fade_edges(z / np.max(np.abs(z)), 0.004, 0.006)


def boom(dur=3.0, f=36.7, drop=70, seed=0):
    """Cinematic low hit: pitch-dropping sub, drum body, dark noise."""
    n = ns(dur)
    t = np.arange(n) / SR
    fr = f + drop * np.exp(-t * 20)
    x = np.sin(TAU * np.cumsum(fr) / SR) * np.exp(-t * 1.9)
    x += .55 * np.sin(TAU * np.cumsum(f * 2 + drop * 1.6 * np.exp(-t * 28)) / SR) * np.exp(-t * 4.5)
    r = rng_for("boom", seed)
    x += lp(r.standard_normal(n), 260) * np.exp(-t * 7) * 1.1
    x += bp(r.standard_normal(n), 300, 2600) * np.exp(-t * 26) * .55
    x = np.tanh(1.7 * x)
    return fade_edges(x / np.max(np.abs(x)), 0.0008, 0.4)


def wash(dur=4.0, seed=0, tone=5200):
    """Cymbal-like noise bloom."""
    n = ns(dur)
    t = np.arange(n) / SR
    r = rng_for("wash", seed)
    out = np.zeros((n, 2))
    for c in range(2):
        z = r.standard_normal(n)
        m = np.zeros(n)
        for k in range(22):
            m += np.sin(TAU * r.uniform(3000, 11500) * t + r.random() * 6) * np.exp(-t * r.uniform(1.2, 4))
        out[:, c] = svf(z, 2500 + tone * np.exp(-t * 1.3), .8, "bp") * np.exp(-t * 1.5) + .05 * m
    out = hp(out, 1800)
    return fade_edges(out / np.max(np.abs(out)), 0.003, 0.5)


# ------------------------------------------------------------------ space

def make_ir(dur, pre=0.012, lowdecay=1.0, highdecay=0.35, seed=0, early=True):
    """Stereo impulse response: early taps plus a band-split decaying diffuse tail."""
    n = ns(dur * 1.25)
    t = np.arange(n) / SR
    r = rng_for("ir", seed)
    out = np.zeros((n, 2))
    bands = [(80, 250, lowdecay * .85), (250, 900, 1.0), (900, 3000, .78), (3000, 7000, .55), (7000, 13000, highdecay)]
    for c in range(2):
        for lo, hi, k in bands:
            z = bp(r.standard_normal(n), lo, hi)
            out[:, c] += z * np.exp(-6.91 * t / (dur * k))
        out[:, c] *= 1 - np.exp(-t / 0.02)
    out = np.vstack([np.zeros((ns(pre), 2)), out])[:n]
    if early:
        peak = np.max(np.abs(out))
        for i in range(14):
            at = ns(pre * .5 + r.uniform(.003, .06))
            out[at, int(r.integers(2))] += peak * 1.5 * r.uniform(.3, 1) * (-1 if r.random() < .5 else 1) * np.exp(-at / SR * 22)
    out = hp(out, 140)
    return out / np.sqrt(np.sum(out ** 2) / 2)


def convolve(x, ir):
    return np.stack([signal.oaconvolve(x[:, c], ir[:, c])[: x.shape[0]] for c in range(2)], 1)


# ---------------------------------------------------------------- dynamics

@njit(cache=True)
def _follow(x, att, rel):
    out = np.empty_like(x)
    e = 0.0
    for i in range(x.shape[0]):
        v = x[i]
        c = att if v > e else rel
        e = c * e + (1 - c) * v
        out[i] = e
    return out


def follow(x, att, rel):
    return _follow(np.ascontiguousarray(x, dtype=np.float64), np.exp(-1 / (att * SR)), np.exp(-1 / (rel * SR)))


def compress(x, thresh_db=-18, ratio=2.0, att=0.02, rel=0.18, knee=8):
    lvl = 20 * np.log10(np.maximum(follow(np.max(np.abs(x), 1), att, rel), 1e-6))
    over = lvl - thresh_db
    over = np.where(over < -knee / 2, 0, np.where(over > knee / 2, over, (over + knee / 2) ** 2 / (2 * knee)))
    return x * (10 ** (-over * (1 - 1 / ratio) / 20))[:, None]


def true_peak(x):
    return float(np.max(np.abs(signal.resample_poly(x, 4, 1, axis=0))))


def limit_gain(x, ceiling_db=-2.0, look=0.004, rel=0.12):
    """Gain curve of a look-ahead limiter driven by a 4x oversampled peak detector."""
    from scipy.ndimage import minimum_filter1d, uniform_filter1d
    c = db(ceiling_db)
    up = np.max(np.abs(signal.resample_poly(x, 4, 1, axis=0)), 1)
    n = x.shape[0]
    pk = up[: n * 4].reshape(n, 4).max(1)
    g = np.minimum(1, c / np.maximum(pk, 1e-9))
    w = ns(look) | 1
    g = minimum_filter1d(g, 2 * w + 1)
    g = 1 - follow(1 - g, 0.00005, rel)                   # instant attack, smooth release
    g = np.minimum(g, minimum_filter1d(g, w))
    return uniform_filter1d(g, w)


def limit(x, *a, **k):
    return x * limit_gain(x, *a, **k)[:, None]


# ---------------------------------------------------------------- metering

def _kweight(x):
    # ITU-R BS.1770 K-weighting at 48 kHz
    x = signal.lfilter([1.53512485958697, -2.69169618940638, 1.19839281085285],
                       [1.0, -1.69065929318241, 0.73248077421585], x, axis=0)
    return signal.lfilter([1.0, -2.0, 1.0], [1.0, -1.99004745483398, 0.99007225036621], x, axis=0)


def lufs(x):
    """Gated integrated loudness (BS.1770-4)."""
    if x.ndim == 1:
        x = x[:, None]
    y = _kweight(x) ** 2
    c = np.vstack([np.zeros((1, y.shape[1])), np.cumsum(y, 0)])
    w, h = ns(.4), ns(.1)
    starts = np.arange(0, max(1, x.shape[0] - w), h)
    p = np.sum((c[np.minimum(starts + w, x.shape[0])] - c[starts]) / w, 1)
    l = -0.691 + 10 * np.log10(np.maximum(p, 1e-12))
    k = p[l > -70]
    if not len(k):
        return -np.inf
    rel = -0.691 + 10 * np.log10(np.mean(k)) - 10
    k = p[(l > -70) & (l > rel)]
    return float(-0.691 + 10 * np.log10(np.mean(k)))


def read_wav(path):
    from scipy.io import wavfile
    sr, x = wavfile.read(path)
    if x.dtype == np.int16:
        x = x / 32768.0
    elif x.dtype == np.int32:
        x = x / 2147483648.0
    return sr, x.astype(np.float64)


def write_wav(path, x):
    """48 kHz 16-bit with deterministic TPDF dither (digital silence stays silent)."""
    from scipy.io import wavfile
    r = rng_for("dither")
    d = (r.random(x.shape) - r.random(x.shape)) * (np.abs(x) > 1e-7)
    y = np.clip(np.round(x * 32767 + d), -32768, 32767).astype(np.int16)
    wavfile.write(path, SR, y)
