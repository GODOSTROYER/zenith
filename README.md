# Zenith film

Product film for Zenith: 1 min 54 s, narrated, rendered from code with [HyperFrames](https://hyperframes.heygen.com) 0.8.157.
This branch holds only the film; it shares no history with the product code.

## Render in 4K

Needs Node 22 or newer, ffmpeg, and about 60 GB of free disk for temporary frames. No API keys, and Zenith itself is not needed.

```bash
node tools/render.mjs --test    # 2-second 4K self-check, run this first
node tools/render.mjs           # full film: 3840x2160, 60 fps -> renders/zenith-film-4k60.mp4
```

Other options: `--1080`, `--workers N`, `--crf N` (default 12), `--hw` (hardware encoder, faster, slightly lower quality), `--supersample 1.5` (draws larger than 4K, then shrinks; slow, needs a lot of memory).

The script checks the finished file's size, frame count and audio, and prints `OK` or `CHECK`.

Step by step for a Mac: [HANDOFF.md](HANDOFF.md).

## How 4K stays sharp

- `assets/hidpi.js` gives every canvas a backing store at the real output resolution, so scenes are drawn at 4K rather than enlarged. At 1080p it does nothing.
- Tilted app screens in scene 5 are laid out 2.5 times larger and scaled back, so the close-up keeps its detail.
- App screens are 4x captures (6x for the close-up). Nothing has to be captured again.

## What is here

| Path | What |
| --- | --- |
| `compositions/` | Ten scenes |
| `assets/zkit.js` | Shared 3D city, mark, lettering and mascot |
| `assets/audio/final-mix.flac` | Finished voice, music and effects (-16 LUFS). `narration.flac` and `score.flac` are stems |
| `assets/ui/` | Real app screens on invented demo data |
| `tools/film.json`, `tools/assemble.mjs` | Scene table, and the script that writes `index.html` from it |
| `tools/shot.mjs`, `playcheck.mjs`, `seams.mjs`, `compare4k.py` | Checks. The first two need Playwright (`PLAYWRIGHT_FROM` may point at a project that has it) |
| `tools/audio/` | Score scripts, kept for reference |
| `BRIEF.md`, `STORYBOARD.md`, `frame.md` | Claims and evidence, scene plan, look |

Prices and the refusal come from Zenith's own code on demo data. The film labels estimates, simulation, the sandbox and AWS Preview. The voice is synthetic (Gemini TTS).

## Licences

Fonts: SIL Open Font License (`licenses/`). Sound effects: Pixabay, mixed into the film and not included as files. GSAP: GreenSock standard licence.
