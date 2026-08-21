# Now Now — spec and architecture

## Goal

An Electron desktop pet: a cat that lives on top of my desktop, idles, walks,
sleeps, and can be dragged around. The artwork is derived from photographs of my
own cat, cut into layers and animated with PixiJS.

**No AI model runs at runtime.** All image processing happens offline in a
separate asset script. The app only plays back pre-baked textures.

All three phases of the original brief are built and running, so this file has
stopped being a plan and describes the thing as it stands: what it is meant to
be, and the shape it actually has. `PROGRESS.md` records how it got here — the
measurements, the platform traps, and the phase-by-phase verification results.
Where this file and the code disagree, the code wins and one of the two needs
fixing.

## Ground rules

1. **Minimal dependencies.** Electron, PixiJS, and the build tooling. Nothing
   else without asking me first. No state management library, no UI framework in
   the pet window, no animation library. As it stands there are no runtime
   `dependencies` at all: Pixi is bundled into the renderer at build time and
   everything else is Electron or a Node built-in.
2. **No speculative abstractions.** Don't build a plugin system, a theme engine,
   or a config schema for features that don't exist yet. Write the concrete
   thing.
3. **Ask before installing anything not in the stack list.**
4. If something in here turns out to be wrong or impossible, stop and tell me
   rather than silently working around it.
5. If you change behaviour this file describes, change this file in the same
   commit. A spec that has quietly drifted is worse than no spec.

## Stack

- Electron 43
- electron-vite + TypeScript
- PixiJS pinned at 8.19.0, v8 API. v7 and v8 differ significantly —
  `renderer.plugins.interaction` no longer exists in v8. If you find yourself
  writing v7-style code, check the version first.
- The offline asset pipeline is a plain Node script with no dependencies at all:
  its own PNG codec over `node:zlib`.

No Vue anywhere in the pet window. If a settings window is added later, Vue is
fine there.

### The renderer's CSP shapes two of Pixi's defaults

The page runs under `default-src 'self'` with no `'unsafe-eval'` and no `blob:`
script, and it stays that way. Two consequences, both handled at the top of
`renderer/src/main.ts`:

- `import 'pixi.js/unsafe-eval'` — Pixi builds its shader and uniform sync code
  with `new Function`. The interpreted equivalents are slightly slower per
  uniform upload and worth it.
- `loadTextures.config.preferWorkers = false` — Pixi decodes images in a worker
  built from a `blob:` URL. The layers load once at startup, so decoding them on
  the main thread costs nothing worth widening the policy for.

The renderer also asks for `preference: 'webgl'` rather than Pixi's WebGPU-first
default: transparent surfaces still composite inconsistently through WebGPU on
some Windows drivers.

---

## Architecture

### The process split, and the whole IPC surface

`main` owns the window; the renderer owns the cat. Five things cross, all
declared in `preload/index.ts`:

| channel | direction | meaning |
|---|---|---|
| `cat:set-interactive` | renderer → main | the hit-test answer flipped |
| `cat:drag-start` / `cat:drag-end` | renderer → main | mouse went down / up on the cat |
| `cat:walk-step` | renderer → main | move the window this many pixels |
| `cat:walk-blocked` | main → renderer | that way is the display edge; turn round |

Keep `main` free of animation logic and the renderer free of window management.
Walking crosses that line out of necessity — the cat walks by moving the real
window, and only main may do that — so the renderer decides *how far* and main
decides *whether that lands on a display*.

The cat is the whole app: `main/index.ts` takes a single-instance lock (a second
instance would be a second cat), quits when the window is gone on every platform
(there is no dock or taskbar entry to reopen from and no document to keep alive),
and destroys the tray and windows on `before-quit`.

### The window (`main/window.ts`)

Frameless, transparent, always-on-top, `skipTaskbar`, not resizable, no shadow,
`backgroundColor: '#00000000'`. Plus two that are easy to mistake for noise:
`roundedCorners: false`, because Windows 11 rounds every window and would clip
the sprite, and `acceptFirstMouse: true`, because on macOS the first click is
otherwise swallowed activating the window.

- **The size comes from the art, not from code.** The asset script measures the
  assembled cat and writes `window` into `assets/cat.json`; `main/assets.ts`
  reads it. Currently 436×316 with the root at (218, 244). Regenerating the
  assets resizes the window with no code change, and the renderer reads the same
  number from the same place.
- Shown on `ready-to-show` with `showInactive`, not `show`: the cat appearing
  must never steal focus from whatever is being typed into, and holding the
  first paint until the cat exists is what avoids a white flash.
- `setAlwaysOnTop(true, 'screen-saver')` and `setVisibleOnAllWorkspaces(true, {
  visibleOnFullScreen: true })`. The constructor's `alwaysOnTop` uses the
  `floating` level, which on macOS still sits below fullscreen windows and the
  dock. On Windows both map to the same topmost flag, so this is a no-op there
  rather than a branch.
- **`setIgnoreMouseEvents(true, { forward: true })` must be called after the
  window is shown.** On Windows the forwarding is implemented by subclassing the
  child HWND that hosts the web contents, and that HWND does not exist at
  construction time. An early call silently forwards nothing and the cat ignores
  the cursor for the first ~15 seconds of its life.

### Per-pixel click-through

The window covers a rectangle but the cat only occupies part of it. Clicks on
the transparent area must pass through to whatever is underneath; clicks on the
cat must hit the app.

- The window starts click-through with `forward: true`. That flag is
  load-bearing: it keeps `mousemove` arriving in the renderer while the window
  ignores clicks, and that is the only reason we ever learn the cursor came
  back. Without it the window goes deaf.
- The renderer tests the cursor against the cat's alpha at 30 Hz and sends IPC
  only when the answer *changes*, not every frame. The test is cheap; the state
  change is an IPC round trip and a window-style change in main.
- Main toggles `setIgnoreMouseEvents(false)` over the cat and `(true, { forward:
  true })` off it.
- Both sides freeze this during a drag. A fast drag can pull the cursor off the
  silhouette, and going click-through mid-drag drops the mouse.
- Note the asymmetry the scheme creates: `mousemove` arrives whether or not the
  window is interactive, but `mousedown` only arrives when it is. So receiving a
  mousedown at all already means the cursor was over an opaque pixel, and the
  drag path needs no hit test of its own.

### The hit test itself (`renderer/src/hit-test.ts`)

Never touches the GPU. `renderer.extract` — render the stage, read the pixel
under the cursor — costs a readback and a pipeline stall per test, which at
30 Hz is more expensive than the whole rest of the app.

Instead each silhouette layer keeps its source image's alpha channel in a plain
`Uint8Array`, copied once at load. A test costs, per layer: an axis-aligned
bounding-box reject against the sprite's world bounds, a `toLocal()` to put the
cursor in the sprite's own space, and one array lookup. Alpha ≥ 128 counts as
solid, so half-transparent fur edges do not.

This stays correct while the cat animates for free: `toLocal` undoes the whole
parent chain, so rotation and scale resolve. The one texture swap — the blink —
swaps its mask along with the texture, because the two cut-outs do not have
identical outlines.

**The masks are full resolution, not the quarter-resolution the original brief
asked for.** Reducing a cell to the average alpha erodes anything thinner than
the cell: a 4 px ear tip stopped being clickable while it was plainly drawn.
Reducing to the maximum fixes the erosion but dilates the outline, which closed
the 14 px gap between the ears down to about 6. Keeping every pixel avoids the
choice for 71 KB of masks at the current size, which grows with the square of the
cat's height; if the art ever grows enough to matter, max-pooling down is the
direction to go, since being generous about the outline is the right way to be
wrong for a click target.

### Dragging (`main/input.ts`)

**Do not use `-webkit-app-region: drag`.** It fights `setIgnoreMouseEvents`.

The renderer only reports that a drag started and ended. The positions come from
`screen.getCursorScreenPoint()`, polled every 16 ms in main, *not* from the
renderer's mousemove coordinates: renderer coordinates are CSS pixels relative
to the window, and converting them to screen coordinates means a scale factor
that changes halfway through a drag across monitors with different DPI.
`getCursorScreenPoint()` and `setPosition()` are both in the same DIP space, so
there is nothing to get wrong. Polling also means the drag keeps up if the
cursor briefly outruns the window.

The grab offset is recorded so the cat doesn't jump under the cursor. The
position is only corrected on drop — clamping mid-drag would make the window
fight the cursor at display edges. Hiding or closing the window and losing
renderer focus all force the drag to end, because a missed `drag-end` means a
cat that follows the cursor forever.

### Walking

The renderer accumulates 42 px/s into whole-pixel steps, carrying the sub-pixel
remainder, since window positions are integers. Main applies a "never worse"
clamp rather than a hard one: the cat stops at the edge of the display it is on,
but a cat left hanging off the side by a drag can still walk back inwards
instead of being snapped into place. When the clamp bites, main answers
`cat:walk-blocked` and the machine flips direction.

Facing is `root.scale.x = ±1`. The body's pivot is its ground contact, so
mirroring the root turns the cat around on the spot rather than sliding it
sideways.

### Multi-monitor (`main/displays.ts`, `renderer/src/pixel-ratio.ts`)

Window position is in screen coordinates throughout. On
`display-metrics-changed`, `display-added` and `display-removed`, main
re-asserts the window size — moving between monitors with different scale
factors can leave the window a different DIP size than it was created with — and
clamps it back onto a real display, keeping at least 48 px reachable so the cat
can hang off an edge without becoming unreachable.

On the renderer side, dragging onto a monitor with different DPI does not change
the window's size in CSS pixels, so no resize event fires — but
`devicePixelRatio` changes and the canvas is left rendering at the old density.
A `matchMedia` query on the current `dppx` is the only thing that reliably fires
on the change, and it has to be re-created each time because the query names the
old ratio.

### Tray (`main/tray.ts`, `main/startup.ts`)

The app has no window chrome and no taskbar entry, so the tray is the only way
to control it. The menu is Show/Hide, Run at startup, Quit, and it is rebuilt on
every change so what it shows is read rather than remembered.

"Run at startup" is the OS's own login item (`app.setLoginItemSettings`) — the
per-user Run key on Windows, a login item on macOS. Nothing of ours to persist
or migrate, and if the user turns it off in Task Manager or System Settings that
reads back as off. It is disabled in development, where `process.execPath` is
`node_modules`' electron.exe and enabling it would register a bare Electron that
outlives the dev session.

### The scene graph (`renderer/src/cat.ts`)

The cat is a nested `Container` hierarchy built from the manifest, not a flat
sprite and not hard-coded. Each layer is a Container holding one Sprite at its
origin: the container carries the transform and the child layers, the sprite
only draws. Pixi v8 deprecates parenting onto a Sprite, and the split also keeps
a sprite's local space equal to its texture space no matter what the container
above it is doing — which is what the hit test relies on.

What the current art produces:

```
root                  positioned at the cat's ground contact point
├── shadow            generated soft ellipse
└── body              scaleY breathing
    ├── tail          drawn BEHIND the body; sine sway about its base
    └── head          head drop; the blink swaps this whole texture
```

`behind: true` inserts a layer ahead of its parent's own sprite while it still
inherits the parent's transform. The tail needs it: a cut-out tail has a blunt
end where it was separated, and that end has to hide under the haunch.

Ear layers are optional. `earLeft` / `earRight` are `Container | null` and the
animator skips the twitch when they are absent, which is the current state — the
sheet's heads arrive with the ears attached. See PROGRESS.md's open items for
why fixing that is art work rather than code.

**Pivot math.** Sprites are left at their default anchor of 0, so a layer's
coordinate space and its texture's pixel space are the same thing. On top of
that, both on the container: `pivot` is the hinge, in the layer's own texture
pixels; `position` is where that hinge sits, in the *parent's* texture pixels.
Pixi applies `translate(position) * rotate * scale * translate(-pivot)`, so the
pivot point is what lands at `position` and rotation turns about it. That is
what makes an ear rotate about its base instead of sliding, and it means both
numbers are things you can measure straight off the source images in an editor.

`rotationDeg` is a layer's resting angle, for art whose own orientation is wrong
for where it hangs. The animator treats it as that layer's zero and moves around
it, so pose angles stay readable as "how the cat feels" rather than absorbing a
constant that is really about how the art was cut.

### Motions (`renderer/src/animation.ts`)

Everything that moves a sprite lives here, and nothing else touches one.

- **Breathing:** `body.scale.y`, about 2% at 0.25 Hz when idle.
- **Tail:** sine rotation about the resting angle, with slow drifts on both rate
  and amplitude at frequencies that share no common period with the sway, so it
  never settles into a countable rhythm.
- **Blink:** the head texture swaps for ~120 ms at random intervals of 3–8 s.
  Held shut while asleep.
- **Ear twitch:** one ear at a time, 13°, half a sine over 180 ms, every 9–26 s.
  Inert with the current art, as above.
- **Walk bob:** `|sin|` at 2.2 Hz, so both halves of the stride push the cat up
  rather than up then down.
- **Contact shadow:** scale and alpha track the chest's rise and the stride's
  lift. Without that it reads as a sticker printed under the cat rather than a
  shadow.

Pose changes are followed with a frame-rate-independent exponential ease rather
than switched, so transitions between states don't pop.

### Behaviour (`renderer/src/behaviour.ts`)

A plain explicit state machine — a map of states to allowed transitions, a
duration range per state, and a tick function. No library. States: `idle`,
`sit`, `walk`, `sleep`, `dragged`. An illegal transition throws rather than
being quietly ignored.

Every state except `dragged` runs for a random duration inside its own range
(idle 4–12 s, sit 6–20 s, walk 3–9 s, sleep 120–300 s) and then picks one of its
allowed successors. `dragged` is entered by input and returns to `idle` on
release.

Sleep is never picked at random: after 180 s with nobody touching the cat,
sleepiness ramps from 0 to 1 over the following 120 s and is rolled against at
each transition. A hover, a grab or a release resets that clock — the cursor
coming over the cat counts as someone paying it attention.

The machine owns *what the cat is doing*, a pose table says what that looks
like, and animation.ts is the only thing that touches sprites.

### The asset pipeline (`scripts/import-art.mjs`)

A standalone Node script, not part of the app build, though `predev` and
`prebuild` run it. Input is one cut-out sheet at `pic/cat-sheet.png`: every body
part on a transparent background, already separated with gaps between the
pieces.

It finds each piece as the largest alpha island inside a named search rectangle
(rectangles beat exact coordinates — the gaps are generous, and it stays obvious
what to change if the sheet is regenerated), trims them, scales everything by
one factor so the assembled cat is `TARGET_HEIGHT` tall (220 px — the one knob
for the cat's size, and the only thing that needs changing to resize it),
dissolves the head's lower
outline into the chest so it doesn't end on a cut edge, and sizes the window to
the assembly — swinging each rotating layer through its whole sweep rather than
measuring it once at rest, plus 24 px of slack for the motions that don't
rotate. `check-clearance.mjs` is the check on that arithmetic. Outputs, all into
`assets/`:

```
body.png  tail.png  head.png  head-closed.png  shadow.png
cat.json      window size, root, and every layer's parent / pivot / position
tray.png      32 px, the cat's face
icon.png      256 px, the same face; electron-builder derives the .ico from it
preview.png   debug composite at resting transforms, for checking pivots
              without launching the app
```

Two invariants in there are enforced rather than trusted, because both are the
kind of thing that silently rots: the head's dissolve is checked against the
body actually being behind every pixel it fades, and the preview composites in
the same order the app paints in.

**Background removal was not needed.** The sheet already carries a real alpha
channel with the fur and whiskers intact, so the brief's question of which
matting model preserves whiskers never came up. If a future sheet arrives with a
painted background, that step belongs here, ahead of the island finding.

`pic/` is not in the repository and the generated `assets/` is — PROGRESS.md
explains that inversion. So the script is a no-op on a checkout without the art
and leaves the committed assets alone, failing loudly only if both are missing.

### Packaging

`npm run dist` → electron-builder, NSIS, per-user so there is no UAC prompt,
producing `dist/Now Now-Setup-<version>.exe`. Only `out/**` and package.json go
into the asar; there are no runtime dependencies to ship.

`assets/` has to sit *outside* the asar, next to it in `resources/`, because
main opens two of those files directly: cat.json for the window size and
tray.png for the icon. Only those two are copied. The renderer does not use that
copy — Vite bundles its own into the asar and loads it relative to index.html.

---

## Invariants

The things that must stay true. PROGRESS.md has the measured results and the CPU
numbers; this is the list to re-check after touching the shell or the art.

- No visible background rectangle, no border, no white flash on launch.
- Clicking the transparent area passes through — including holes *inside* the
  outline, like the gap between the ears.
- Clicking the cat is received by the app, and stays correct while the cat
  animates: the silhouette changes shape as the layers move.
- Dragging picks the cat up, it stays where it is dropped, and crossing a
  monitor boundary with different scaling neither teleports nor resizes it.
- The cat never reaches the edge of its own window, in any pose or either
  facing. `npm run check:clearance` proves this against the current art and
  fails if it stops being true — the two ways to break it are retuning a pose in
  behaviour.ts to reach further, and changing the art without re-running the
  importer's margins.
- The cat stays on top of a maximised window.
- Walking stops at display edges, and a cat left hanging off one can get back.
- Blink and ear twitch don't fire on a visible fixed rhythm.
- The tray quits cleanly with no orphaned process.
- Idle CPU with the hit-test loop running stays in the same order as the table
  in PROGRESS.md.

Hardware acceleration is fine on this window — measured, no flicker, so
`app.disableHardwareAcceleration()` is *not* needed and should not be added
without a measurement that says otherwise.

## Where this ended up differing from the original brief

Kept here because each one is a decision someone will otherwise re-litigate.

- Hit-test masks are full resolution, not quarter. Erosion and dilation, above.
- Drag positions are polled in main rather than taken from renderer mousemove.
  DPI, above.
- Walking needed a fifth IPC channel and a message going the other way; the
  brief expected only the hit-test toggle and drag positions to cross.
- The blink swaps the whole head rather than an eyes layer, and the ear twitch
  has no layers to move. Both follow from how the art is cut, not from choice.
- Phase 3 is an importer for an already-cut, already-transparent sheet. The
  brief's photo → layers path — background removal from the four JPGs with the
  whiskers preserved — is not built, and the brief asks that the tool choice be
  flagged before it is.
- Launch-on-startup was on the deferred list and is now built, as the tray
  checkbox above.

## Deferred — do not build these yet

Fullscreen-app detection (hiding the cat when a game or presentation is in the
foreground), settings UI, multiple cats, sound, click reactions. Mentioning them
here so you don't design them in; I'll open them as separate tasks.

## Project structure

```
src/
  main/
    index.ts       entry, single-instance lock, wiring, teardown
    window.ts      the BrowserWindow and all its flags
    input.ts       everything that crosses IPC: click-through, drag, walk
    displays.ts    keeps the cat on a real monitor
    tray.ts        tray icon and menu
    startup.ts     the OS login item behind "Run at startup"
    assets.ts      assets dir + window size read from the manifest
  preload/
    index.ts       the whole contextBridge surface (5 methods)
  renderer/
    index.html     CSP and the transparent page
    src/
      main.ts        boot and wire-up
      cat.ts         builds the Container tree from the manifest
      animation.ts   every motion; the only thing that moves a sprite
      behaviour.ts   the state machine and the pose table
      hit-test.ts    alpha masks and the per-pixel test
      pointer.ts     mouse events, the 30 Hz loop, the drag lifecycle
      pixel-ratio.ts keeps the canvas matched to the monitor's DPI
assets/            generated PNGs + cat.json — committed, unlike pic/
scripts/
  import-art.mjs       the offline asset pipeline
  check-clearance.mjs  proves the cat cannot clip its own window
docs/              this file, the handover notes, the screenshot
```

## Notes

- Comment the click-through logic and the pivot math. Everything else should be
  self-explanatory; if it isn't, simplify it rather than commenting it.
- Where an Electron API behaves differently per platform, note the difference in
  a comment rather than silently branching.
- Where a number in one file depends on a number in another — the tail's sweep
  in the importer against the pose table in behaviour.ts — say so in a comment
  at both ends. Nothing enforces it.
- I want to be able to read this codebase in six months. Optimise for that over
  cleverness.
