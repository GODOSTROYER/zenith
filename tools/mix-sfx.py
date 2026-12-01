"""Premix tools/sfx.json into one stereo file. Run from the film folder."""
import json, subprocess, wave
import numpy as np
SR = 48000
data = json.load(open('tools/sfx.json'))
N = int(SR * data['total'])
mix = np.zeros((N, 2), np.float32)
cache = {}
for t, name, vol, dur in data['list']:
    if name not in cache:
        raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', f'assets/sfx/{name}.mp3', '-f', 'f32le', '-ac', '2', '-ar', str(SR), '-'], capture_output=True, check=True).stdout
        a = np.frombuffer(raw, np.float32).reshape(-1, 2).copy()
        a /= max(1e-6, np.abs(a).max())
        cache[name] = a
    a = cache[name][: int(dur * SR)].copy()
    if name.startswith('impact-bass'):
        # These samples sustain for 2+ s; shape them into hits so quiet moments stay quiet.
        tau, cut = (0.34, 1.3) if vol >= 0.8 else (0.2, 0.75) if vol >= 0.55 else (0.13, 0.5)
        a = a[: int(cut * SR)]
        a *= np.exp(-np.arange(len(a)) / SR / tau)[:, None].astype(np.float32)
    fade = min(len(a), int(0.08 * SR))
    a[-fade:] *= np.linspace(1, 0, fade)[:, None]
    i = int(t * SR)
    a = a[: N - i]
    mix[i : i + len(a)] += a * vol
mix = np.tanh(mix)
with wave.open('assets/sfx/sfx-mix.wav', 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((np.clip(mix, -1, 1) * 32767).astype('<i2').tobytes())
print('peak', float(np.abs(mix).max()))
