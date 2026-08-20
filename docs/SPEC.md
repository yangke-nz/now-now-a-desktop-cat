# Desktop Cat Pet — Project Spec

## Goal

An Electron desktop pet: a cat that lives on top of my desktop, idles, walks, sleeps, and can be dragged around. The artwork is derived from 4 photos of my own cat, cut into layers and animated with PixiJS.

**No AI model runs at runtime.** All image processing happens offline in a separate asset script. The app only plays back pre-baked textures.

## Ground rules — read these before writing any code

1. **Build in the phases below, in order.** Stop at the end of each phase, run its verification checklist, and report results to me. Do not start the next phase until I say go.
2. **Minimal dependencies.** Electron, PixiJS, and the build tooling. Nothing else without asking me first. No state management library, no UI framework in the pet window, no animation library.
3. **No speculative abstractions.** Don't build a plugin system, a theme engine, or a config schema for features that don't exist yet. Write the concrete thing.
4. **Ask before installing anything not in the stack list.**
5. If something in this spec turns out to be wrong or impossible, stop and tell me rather than silently working around it.

## Stack

- Electron (latest stable)
- electron-vite + TypeScript
- PixiJS v8 for the renderer
- Node scripts for the offline asset pipeline (separate from the app build)

Pin PixiJS to a v8.x version and use the v8 API. v7 and v8 differ significantly — `renderer.plugins.interaction` no longer exists in v8. If you find yourself writing v7-style code, check the version first.

No Vue anywhere in the pet window. If a settings window is added later, Vue is fine there.

---

## Phase 1 — The transparent shell

This is the highest-risk phase. Everything else is ordinary application code; this part has platform-specific behaviour that either works or doesn't. Do this first and prove it works before any art exists.

### Requirements

**Window**
- Frameless, transparent, always-on-top, not in the taskbar, not resizable, no shadow.
- `backgroundColor: '#00000000'`.
- On macOS: `win.setAlwaysOnTop(true, 'screen-saver')` and `win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })` so it floats over other spaces.

**Per-pixel click-through — the crux of this phase**

The window covers a rectangle but the cat only occupies part of it. Clicks on the transparent area must pass through to whatever is underneath; clicks on the cat must hit the app.

The approach:
- Start the window with `win.setIgnoreMouseEvents(true, { forward: true })`. The `forward: true` is essential — without it the renderer stops receiving `mousemove` and the whole scheme dies.
- The renderer listens for `mousemove`, tests whether the cursor is over an opaque pixel of the current frame, and sends an IPC message to the main process when the answer changes.
- Main process toggles `setIgnoreMouseEvents(false)` when over the cat, back to `(true, { forward: true })` when off it.
- Throttle the hit test to ~30 Hz. Only send IPC on state *change*, not every frame.

For the hit test itself: a cheap bounding-box reject first, then an alpha lookup. Keep a downsampled (e.g. quarter-resolution) alpha mask of the current sprite rather than calling `renderer.extract` every frame — extract is far too slow for this. Document whatever approach you land on in a comment, since this is the part I'll need to understand later.

**Do not use `-webkit-app-region: drag` for window dragging.** It conflicts with `setIgnoreMouseEvents`. Implement dragging manually: mousedown on the cat records the offset, mousemove calls `win.setBounds()` or `win.setPosition()`.

**Tray icon** with a context menu: Show/Hide, Quit. The app has no visible window chrome, so this is the only way to quit it.

**Multi-monitor**
- Window position uses screen coordinates, not display-relative ones.
- Handle `screen.on('display-metrics-changed')` and `display-added` / `display-removed` — reclamp the window into a valid display so it can't get stranded off-screen.
- Test dragging the cat between monitors with different DPI scaling. This is where things usually break on Windows.

**Placeholder art for this phase**

Do not wait for real art. Generate a placeholder PNG programmatically: a 200×200 filled circle with a **transparent hole punched through the middle**. This makes the alpha hit test verifiable — clicking the hole must pass through to the desktop, clicking the ring must not. A plain solid square would pass a bounding-box test and hide a broken alpha lookup.

### Verification checklist for Phase 1

Report on each of these:

- [ ] Window shows the placeholder shape with no visible background rectangle, no white flash on launch, no border.
- [ ] Clicking the transparent area outside the shape activates the window behind it.
- [ ] Clicking the transparent hole *inside* the shape also passes through.
- [ ] Clicking the opaque ring is received by the app.
- [ ] Dragging the shape moves it and it stays where dropped.
- [ ] Shape stays on top of a maximised browser window.
- [ ] Dragging across a monitor boundary with different scaling doesn't teleport or resize it.
- [ ] Tray menu quits the app cleanly with no orphaned process.
- [ ] Idle CPU usage with the hit-test loop running — report the number.

Note any platform where hardware acceleration causes flicker on the transparent window; `app.disableHardwareAcceleration()` is a known workaround but check whether it's actually needed before adding it.

---

## Phase 2 — Animation

Only after Phase 1 passes.

The cat is a nested PixiJS `Container` hierarchy, not a flat sprite:

```
root
└── body          (scaleY breathing)
    ├── head
    │   ├── earLeft   (occasional twitch, rotation about ear base)
    │   ├── earRight
    │   └── eyes      (texture swap for blink)
    └── tail          (sine sway, rotation about tail base)
```

Set each child's pivot to its attachment point so rotations look hinged rather than sliding.

**Motions**
- Breathing: `body.scale.y` oscillating ~2% at roughly 0.25 Hz.
- Tail: sine rotation on the tail container, with slight amplitude and period jitter so it doesn't look metronomic.
- Blink: swap the eyes texture for ~120 ms at random intervals of 3–8 s.
- Ear twitch: rare, one ear at a time.

**Behaviour state machine**

States: `idle` → `sit` → `walk` → `sleep` → `dragged`.

- Keep it a plain explicit state machine — a map of states to allowed transitions and a tick function. No library.
- Transitions are time-based with randomness, except `dragged`, which is entered by input and returns to `idle` on release.
- After N minutes with no interaction, drift toward `sleep`.
- Walking moves the actual window position; the cat should not walk off the edge of the display it's on.

**Contact shadow**: a soft semi-transparent ellipse under the cat, scaled with the body. Without it the cat looks pasted onto the screen rather than sitting on it.

### Verification checklist for Phase 2

- [ ] Idle cat reads as alive from a glance — breathing and tail are visible but not distracting.
- [ ] Blink and ear twitch don't fire on a visible fixed rhythm.
- [ ] Walk moves the window smoothly and stops at display edges.
- [ ] Picking the cat up mid-walk enters `dragged` and returns to `idle` on release.
- [ ] Hit testing still works while the cat is animating — the silhouette changes shape, so the alpha mask must update with it.
- [ ] CPU usage while walking — report the number.

---

## Phase 3 — Asset pipeline

A standalone Node script in `scripts/`, not part of the app build. Input: my 4 JPGs. Output: the layered PNGs and a manifest the app loads.

- Background removal. Prefer a model that preserves fine fur and whiskers — whiskers are thin light-coloured lines and most matting models eat them. Flag the tool choice to me before implementing.
- Output: individual PNGs per layer (`body`, `head`, `ear-l`, `ear-r`, `eyes-open`, `eyes-closed`, `tail`) plus a JSON manifest with each layer's pivot point and parent.
- The layer cutting itself is manual work I'll do in an image editor. The script's job is background removal, trimming, resizing to the target height (~300 px), and generating the manifest skeleton.
- Include a debug mode that composites all layers back together and writes a preview PNG so I can check pivots without launching the app.

---

## Deferred — do not build these yet

Fullscreen-app detection (hiding the cat when a game or presentation is in the foreground), settings UI, multiple cats, sound, click reactions, launch-on-startup. Mentioning them here so you don't design them in; I'll open them as separate tasks.

---

## Project structure

```
src/
  main/        Electron main — window, tray, IPC, display handling
  preload/     contextBridge surface, minimal
  renderer/    PixiJS scene, animation, state machine, hit test
assets/        generated PNGs + manifest
scripts/       offline asset pipeline
```

Keep `main` free of animation logic and `renderer` free of window management. The only thing crossing the IPC boundary is the hit-test toggle and drag positions.

## Notes

- Comment the click-through logic and the pivot math. Everything else should be self-explanatory; if it isn't, simplify it rather than commenting it.
- Where an Electron API behaves differently per platform, note the difference in a comment rather than silently branching.
- I want to be able to read this codebase in six months. Optimise for that over cleverness.
