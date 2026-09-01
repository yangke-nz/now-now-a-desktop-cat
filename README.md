# Now Now — a desktop cat

<p align="center">
  <a href="https://github.com/yangke-nz/now-now-a-desktop-cat/releases/latest"><img src="https://img.shields.io/github/v/release/yangke-nz/now-now-a-desktop-cat?style=flat-square&label=release&color=8b6f5e" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/platform-Windows-8b6f5e?style=flat-square" alt="Platform: Windows">
  <img src="https://img.shields.io/badge/built%20with-Electron%20%2B%20PixiJS-8b6f5e?style=flat-square" alt="Built with Electron and PixiJS">
  <a href="LICENSE"><img src="https://img.shields.io/badge/code-MIT-8b6f5e?style=flat-square" alt="Code licence: MIT"></a>
</p>

<p align="center">
  <img src="docs/screenshot.png" alt="Now Now, sitting on the desktop" width="420">
</p>

This project is for my lovely cat, **Now Now**.

It puts Now Now on my desktop: a small cat that sits on top of every window,
breathes, blinks, wanders off on their own, falls asleep, and can be picked up
and dropped somewhere else. The artwork is cut from photographs of the real Now
Now, so what is on screen is the actual cat rather than a drawing of one.

Everywhere the cat is *not* drawn, clicks pass straight through to whatever is
underneath — so it lives on the desktop without ever getting in the way.

---

## What it does

- **Idles** — breathes at about 0.25 Hz, blinks every 3–8 seconds.
- **Wanders** — walks along the bottom of the screen at ~42 px/s and stops at
  the edge of the display.
- **Sleeps** — after a while of being left alone, and wakes when disturbed.
- **Gets picked up** — click and drag anywhere on the cat; releasing puts them
  down wherever the cursor is.
- **Stays out of the way** — always on top, never in the taskbar, never steals
  focus, and click-through everywhere except the cat's own pixels.
- **Lives in the tray** — hide, show, quit, or have them turn up on their own
  at every login, all from the notification area.

## Getting it

**[Download the installer](https://github.com/yangke-nz/now-now-a-desktop-cat/releases/latest)**
— `Now Now-Setup-<version>.exe`, Windows, about 100 MB. Run it and the cat is on
your desktop; it installs per-user, so there is no admin prompt.

The installer is unsigned, so Windows SmartScreen shows *"Windows protected your
PC"* on first run — **More info → Run anyway**. Nothing else to configure; the
cat appears bottom-left and lives in the notification area.

To remove it: Settings → Apps → Now Now → Uninstall.

## Building it yourself

```bash
npm install
npm run dev        # regenerates the art, then starts the app with hot reload
```

Other tasks:

```bash
npm run build      # regenerate art + build to out/
npm run dist       # build + package -> dist/Now Now-Setup-<version>.exe
npm run typecheck
```

`npm run dev` and `npm run build` both regenerate `assets/` from `pic/` first, so
the art and the app can never drift apart. `pic/` holds the photographs and is
not in the repository — `assets/` is committed in its place, and the art step
quietly does nothing when the sheet is absent, so a fresh clone still builds and
runs.

> If you are running from an editor's integrated terminal, `ELECTRON_RUN_AS_NODE`
> may be set in the environment, which makes Electron start as plain Node.
> Launch with `env -u ELECTRON_RUN_AS_NODE ...` if the app refuses to start.

## How it is put together

| | |
|---|---|
| **Shell** | Electron — a frameless, transparent, always-on-top window |
| **Drawing** | PixiJS v8, one `Container` per body part |
| **Build** | electron-vite + TypeScript |
| **Art** | offline Node script; nothing image-related runs at runtime |

```
src/main/        the window, the tray, click-through, dragging, displays
src/preload/     the whole IPC surface — five methods
src/renderer/    the cat: scene graph, state machine, animation, hit testing
scripts/         the offline art pipeline
docs/            the spec, the handover notes, the screenshot
assets/          the cat's layers + manifest — GENERATED, never edit by hand
pic/             the photographs and art sheets — NOT in the repository
```

Two ideas carry most of the design:

**The art decides how big the window is.** `scripts/import-art.mjs` measures the
assembled cat — including how far the tail can swing — and writes the window size
into `assets/cat.json`. The app reads it. New art resizes the window with no code
change.

**Hit testing never touches the GPU.** Each layer keeps a copy of its alpha
channel in a plain array. Deciding whether the cursor is on the cat costs a
bounding-box reject, one coordinate transform and one array lookup — which is
what makes it affordable to ask 30 times a second, every second, forever.

## The art pipeline

`pic/` holds the photographs of Now Now and the cut-out sheets derived from them;
`pic/cat-sheet.png` is the one the build reads. It is kept outside the repository,
so `assets/` is committed and the pipeline only runs on a machine that has the
art. `npm run assets` finds each body part on the sheet, trims it, scales it, works
out where the pieces hang off one another, and writes the layer PNGs plus a
manifest.

It also writes `assets/preview.png`, a flat composite of every layer at rest —
the fastest way to check the cat is assembled correctly without launching
anything.

No AI model runs at runtime. The app only plays back pre-baked textures.

## Further reading

- **[docs/SPEC.md](docs/SPEC.md)** — what this is meant to be, and how the built
  thing is put together: the process split, the click-through scheme, the scene
  graph, the asset pipeline.
- **[docs/PROGRESS.md](docs/PROGRESS.md)** — where it got to, why things are built the way
  they are, and the Windows platform traps that cost real time to find. Read this
  before changing anything in `src/main` or the art pipeline.

## Notes

- Windows only in practice. The window flags include the macOS incantations, but
  nothing has been tested there.
- The cat is about 220 px tall and sits in a window a little larger than that,
  leaving room for the tail to swing. Both numbers come from the art: change
  `TARGET_HEIGHT` in `scripts/import-art.mjs`, re-run `npm run assets`, and the
  window follows. `npm run check:clearance` then proves the cat still cannot
  reach the edge of it in any pose.

## Licence

Code is MIT — see [LICENSE](LICENSE). The imagery of Now Now is not: the layers
and icons in `assets/`, the screenshot, and the photographs they were cut from
are all rights reserved.
