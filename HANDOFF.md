# Handoff: render the 4K master on the Mac (Apple M6, 24 GB)

Everything needed is in this branch. The film is finished; the only job left is the 4K render. Do not redesign scenes.

## 1. Set up (once)

```bash
brew install node ffmpeg
git clone --single-branch --branch film/zenith-4k https://github.com/GODOSTROYER/zenith.git zenith-film
cd zenith-film
node --version
npx --yes hyperframes@0.8.157 browser ensure
```

Node must be 22 or newer. The last command downloads the renderer's browser. Keep the Mac plugged in, with about 60 GB free. `caffeinate` in the commands below stops it sleeping.

## 2. Self-check (a few minutes at most)

```bash
caffeinate -i node tools/render.mjs --test
open renders/zenith-film-test.mp4
```

It must print `OK: 3840x2160 60/1 fps, 120 frames`. The picture is a teal block city on a cream ground with a vermilion sheet sliding over it. Edges should be sharp at full size. The log's `browserGpuMode probe` line should name Apple and Metal.

## 3. Full render

```bash
caffeinate -i node tools/render.mjs
open renders/zenith-film-4k60.mp4
```

Result: `renders/zenith-film-4k60.mp4`, 3840x2160, 60 fps, 6,840 frames, 1:54, with audio. The script prints `OK` when the file checks out.

Defaults on this Mac: 4 workers, Metal drawing, software H.264 at CRF 12 for best quality.

| If | Then |
| --- | --- |
| It runs out of memory or a worker dies | `--workers 2` |
| It is slow and memory is fine (Activity Monitor) | `--workers 5` |
| Encoding is too slow | `--hw` (Apple hardware encoder at 120 Mbit/s) |
| You want to try a faster capture | `--fast`, then compare scenes 5 and 9 closely with the normal capture before trusting it |
| You want even more edge quality | `--supersample 1.5 --workers 1` (much slower) |

## 4. Check before delivering

- Watch it once, with sound.
- Full-size stills at 0:05, 0:31, 0:50, 0:55, 1:18, 1:41 and 1:52: sharp edges, readable text, nothing stray.
- 0:55 is the close-up of the app's "This deploy would be refused" panel. It should be crisp.

## Known

- Built and tested on Windows with an RTX 4060. **Not yet run on macOS.**
- Compared with 1080p on Windows, the 4K frames show the same picture with about 1.4 to 2 times the edge detail. The one visible difference is which windows are lit on the hook tower (0:09).
- The motion blur in fast camera whips is drawn at half resolution on purpose. Those frames are soft in any case.
- HyperFrames' full layout and contrast audit was never run. It timed out on the sister film. Lint has 0 errors.
- Nobody has checked the audio by ear yet. Listen at 0:29, 0:41, 0:53, 1:05, 1:36, 1:49 and 1:51.

## Rules

- This repository is public. No keys, no personal data, no new claims about Zenith.
- Do not commit `renders/`. The 4K file will be over GitHub's 100 MB limit.
