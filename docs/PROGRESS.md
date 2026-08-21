# Now Now — progress and working knowledge

Handover notes for picking this up on another machine. `SPEC.md` is the source of
truth for *what* this is and *how it is put together*; this file records *how it
got there*, the measurements behind the numbers, and the platform traps that cost
real time to find.

Last updated: 2026-08-21.

---

## Status

| Phase | State |
|---|---|
| **1 — transparent shell** | Done, verified. Every checklist item passed. |
| **2 — animation** | Done, verified, with one feature off (ear twitch — see Open items). |
| **3 — asset pipeline** | Partly done. Real art is imported and live; the photo → layers path is not built. |

The app currently runs a real photo-derived tabby cat, not the placeholder.

---

## Getting it running on a new machine

Clone the repository; `node_modules/`, `out/`, `dist/` and `*.tsbuildinfo` are
gitignored and rebuilt locally. `npm install && npm run dev` is enough — the clone
carries a working cat.

### Why `assets/` is committed and `pic/` is not

`pic/` holds the photographs of Now Now and the art sheets cut from them. It is
**gitignored deliberately**: it is 55 MB of full-resolution personal photographs,
which is not what the repository is for. That inverts the usual rule — the
*generated* directory is the one under version control:

```
pic/cat-sheet.png     the sheet the importer reads      NOT in git, 2.8 MB
pic/photos/           the four original photographs     NOT in git, 46 MB
pic/archive/          three superseded sheets           NOT in git, 7.4 MB
assets/               layer PNGs + cat.json + tray/icon IN git, 470 KB
```

`assets/` is the whole of what the app loads at runtime, so committing it is what
makes a clone runnable. The consequences to keep in mind:

- **`assets/` is generated but authoritative.** Still never edit it by hand — but
  on a checkout without `pic/` it cannot be regenerated either, so it is the only
  copy of the cat that exists there.
- **The art pipeline is not reproducible from the repository alone.** `import-art.mjs`
  is committed and readable, but it has no input without the sheet.
- **`npm run assets` is a no-op when the sheet is missing.** It prints a line and
  returns 0, so the `predev` / `prebuild` hooks don't break a clone. It only
  errors if *both* the sheet and `assets/cat.json` are gone, which means there is
  no cat left at all.
- **`pic/` must be carried across machines by hand** — a copy alongside the
  clone, or a backup. Losing `pic/cat-sheet.png` means the cat can never be
  re-cut or re-scaled, only used at the size it was baked at.

All four sheets carry the **same ten pieces in the same places** — body, two
heads, tail, two ears, four eyes — so switching between them is a matter of the
search rectangles and the tail's own geometry, nothing structural. Each was
regenerated to fix a specific defect:

| sheet | what it fixed |
|---|---|
| `archive/sheet-1-tail-duplicated.png`, `sheet-2` | the body cut-out had the cat's **own tail baked in**, so the cat had two |
| `archive/sheet-3-tail-reversed.png` | tail-free body — but the tail piece's dark end was its **base** |
| **`cat-sheet.png`** (in use) | tail redrawn with the dark end as the **tip**, where it belongs |

The photographs were renamed on import to `pic/photos/now-now-01.jpg` … `-04.jpg`
(from the camera's `DSCF5809`, `DSCF8978`, `_DSF7198` and `IMG_20170305_104141`).

```bash
npm install
npm run dev          # regenerates assets/, starts vite + electron
npm run build        # regenerates assets/, builds to out/
npm run dist         # build + package -> "dist/Now Now-Setup-<version>.exe"
npx electron .       # run a build without the dev server
npm run typecheck
```

Toolchain as last used: Node 22.21.1, Electron 43.4.1, PixiJS **pinned** at
8.19.0, electron-vite 5.0.0, TypeScript 5.9.

> **If you are running commands from inside a VS Code extension host / agent
> terminal**, `ELECTRON_RUN_AS_NODE=1` is inherited from the environment. Electron
> then starts as plain Node, `require('electron')` returns a path string, and you
> get `Cannot read properties of undefined (reading 'requestSingleInstanceLock')`.
> Launch with `env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .`.
> A normal terminal is unaffected.

---

## Layout

`README.md` is the front door — what this is and how to run it. This file is the
detail behind it.

```
src/main/
  index.ts       entry, single-instance lock, wiring
  window.ts      the BrowserWindow and all its flags
  input.ts       everything that crosses IPC: click-through, drag, walk
  displays.ts    keeps the cat on a real monitor
  tray.ts        tray icon + Show/Hide, Run at startup, Quit
  startup.ts     the OS login item behind "Run at startup"
  assets.ts      assets dir + window size read from the art manifest
src/preload/
  index.ts       the whole IPC surface (5 methods)
src/renderer/src/
  main.ts        boot and wire-up
  cat.ts         builds the Container hierarchy from the manifest
  behaviour.ts   the state machine (idle/sit/walk/sleep/dragged)
  animation.ts   breathing, tail, blink, ear twitch, shadow
  hit-test.ts    alpha masks + per-pixel hit testing
  pointer.ts     cursor tracking, click-through toggle, drag start/end
  pixel-ratio.ts keeps the canvas sharp across monitors of different DPI
scripts/
  import-art.mjs   art sheet -> layer PNGs + cat.json + tray/app icons + preview
  check-clearance.mjs  proves the cat cannot clip its window, over every pose
docs/
  SPEC.md          the spec, and the architecture as built
  PROGRESS.md      this file
  screenshot.png   used by README.md
pic/               NOT in git — see "Why assets/ is committed and pic/ is not"
  cat-sheet.png    the sheet the importer reads
  photos/          the four original photographs
  archive/         superseded sheets, kept for reference
electron-builder.yml  packaging config; only `npm run dist` reads it
assets/            GENERATED but committed — do not edit by hand
out/, dist/        GENERATED — build output and installer
```

---

## Packaging to an installer

`npm run dist` builds and then runs electron-builder, producing a per-user NSIS
installer at `dist/Now Now-Setup-<version>.exe`. **electron-builder was added
with permission** — it is the one dependency outside the spec's stack list.

`nsis.perMachine: false` keeps the install per-user, so there is no UAC prompt;
`oneClick: false` gives a real installer UI with a choosable directory rather
than a silent one.

The app is named after the cat it is of: `appId: com.nownow.desktopcat`,
`productName: Now Now`. Deliberately not tied to any company. The appId is what
Windows keys the uninstall entry and the AppUserModelID on, so **changing it after
anyone has installed orphans their existing install**: the old entry stays in
Add/Remove Programs and the new version installs alongside it. Pick it once.

The display name lives in **five** places and they have to agree —
`productName` and `shortcutName` in `electron-builder.yml`, `tray.setToolTip` in
`src/main/tray.ts`, `<title>` in `src/renderer/index.html`, and `name` /
`description` in `package.json`.

Note the appId cannot be read back out of the built artifacts — NSIS compresses
its script, so the registry strings are not plaintext in the installer, and the
app exe never carries it at all. What *is* checkable without installing: the
installer contains the product name as UTF-16 (`Now Now` present, `Desktop Cat`
absent), which proves the config is flowing through.

Three things are worth knowing before touching the config:

- **`assets/` must stay OUTSIDE the asar.** `src/main/assets.ts` resolves it as
  `app.isPackaged ? process.resourcesPath/assets : app.getAppPath()/assets`, and
  `extraResources` is what puts files at `process.resourcesPath`. Only `cat.json`
  (window size) and `tray.png` are shipped — the renderer does *not* use this
  copy, because Vite bundles its own into `out/renderer` inside the asar.
- **Keep `dependencies` empty.** electron-builder copies production dependencies
  into the asar whether or not anything requires them at runtime. Pixi is bundled
  into the renderer by Vite, so having it in `dependencies` shipped **77 MB of
  `node_modules/pixi.js` for nothing** — the asar was 76 MB. Moving it to
  `devDependencies` took the asar to **2.1 MB**. Nothing in `src/main` or
  `src/preload` imports it, so this is safe; if that ever changes, the import has
  to move back and the size cost comes with it.
- **The app icon comes from the art.** `import-art.mjs` writes `assets/icon.png`
  at 256 (the cat's face, same as the tray icon but full-resolution).
  electron-builder derives the Windows `.ico` from it, and refuses a PNG smaller
  than 256.

The installer is ~101 MB and `dist/win-unpacked` ~360 MB. Almost all of that is
the Electron runtime; the app's own code and art is the 2.1 MB asar. There is no
tuning that changes this materially.

**Not done: code signing.** The installer is unsigned, so SmartScreen shows
"Windows protected your PC" on first run and the user has to click More info →
Run anyway. Fixing it properly needs a bought code-signing certificate
(`win.certificateFile` + `certificatePassword`, or an EV token). The
"signing with signtool.exe" lines in the build output are electron-builder
stamping the binaries, not authenticode signing.

### Publishing the installer

`dist/` is gitignored; the exe is attached to a GitHub release instead. README
links to `/releases/latest`, which always resolves to the newest one, so the link
needs no editing per version.

```
gh release create v0.2.0 "dist/Now Now-Setup-0.2.0.exe" --title "Now Now 0.2.0" --notes "Windows, per-user install, unsigned."
```

Without `gh`: Releases -> Draft a new release -> attach the file.

- Tag matches `version` in `package.json`, which is also the number in the
  filename.
- Attach only the `.exe`. The `.exe.blockmap` beside it is for electron-updater
  differential downloads, and this app has no auto-updater.

**Verified** by installing nothing and running `dist/win-unpacked/Now Now.exe`
directly: window came up at 580×414, the size at the time (so `cat.json` resolved through
`process.resourcesPath`), the cat rendered (so the art loaded from inside the
asar), and the tray icon appeared as "Now Now" in the notification overflow
(so `tray.png` resolved too — Windows 11 hides new tray icons, so it is under
"Show hidden icons", not on the taskbar). Note that `ELECTRON_RUN_AS_NODE` breaks the
**packaged** exe exactly as it breaks `electron .` — it reported
`bad option: --enable-logging` until launched with `env -u ELECTRON_RUN_AS_NODE`.

---

## Design decisions worth knowing

**Pivot convention.** Every layer is a `Container` holding one `Sprite` at its
origin. Sprites keep `anchor = 0`, so a layer's local space *is* its texture's
pixel space. Then `pivot` = the hinge point in the layer's own texture pixels,
and `position` = where that hinge sits in the **parent's** texture pixels. Both
numbers are things you can measure straight off the source images in an editor.
Pixi applies `translate(position) · rotate · scale · translate(-pivot)`, so the
pivot is what lands at `position` and rotation turns about it. Documented in
`cat.ts`.

**The art sizes the window, not the other way round.** `import-art.mjs` measures
the assembled cat, adds margin for the tail to sway, and writes
`window` + `root` into `assets/cat.json`. `src/main/assets.ts` reads it. Changing
the art resizes the window with no code edit — this really happened twice during
development.

**IPC surface is deliberately tiny** — three things cross: the click-through
toggle, the drag lifecycle, and walking. Walking has to cross because the cat
walks by moving the real window and only main may do that. The renderer says how
far; main decides where that lands on a display.

**Dragging is driven from main**, polling `screen.getCursorScreenPoint()` at
~60 Hz and calling `setPosition`. Both are in the same DIP screen space, so there
is no cursor→screen coordinate conversion to get wrong when crossing monitors
with different scale factors. The renderer only sends start/stop. Do **not** use
`-webkit-app-region: drag`; it fights `setIgnoreMouseEvents`.

**Hit testing never touches the GPU.** Each layer keeps a full-resolution copy of
its alpha channel in a `Uint8Array`. A test is: bounding-box reject → `toLocal()`
→ one array lookup. Because `toLocal` goes through the sprite's transform, this
stays correct while the cat animates — the masks are static, the silhouette moves
above them. `renderer.extract` per frame is far too slow.

**A layer can draw *behind* its parent's own art.** Pixi paints a container's
own sprite before its children, so a child normally sits on top of its parent.
The tail needs the opposite. The manifest flag `behind: true` makes `cat.ts`
insert the layer at index 0 of its parent — ahead of the parent's sprite — so it
still inherits the parent's transform but paints underneath. The importer's
`preview.png` honours the same ordering, so the preview cannot disagree with
the app.

This is what makes the tail placement work at all. The tail's pivot is its cut
end, tucked *well inside* the body silhouette (`position: [0.26, 0.57]`), so only
the sweep past the rump is ever visible: there is no cut edge to hide, the tail
reads as emerging from behind the haunch, and the sway rotates about a plausible
hinge. Placement was chosen by rendering a grid of candidates rather than by
reasoning about it — that took about five minutes and beat three rounds of
guess-and-look.

**Which end of the tail is the base has to be read off the art, not guessed.**
Get it backwards and the cut end waves in the air while the tip is buried in the
cat, which looks exactly like a tail put on upside down. Two tells, and they
agree:

- **Fur direction at the ends.** The base sprays outward from a point, because
  that is where the fur was cut through. The tip's fur runs *along* the tail and
  rounds off. Zoom both ends before deciding — it is unambiguous at 3×.
- **Where the dark banding ends up.** On this cat the tail tip is dark, so a
  correctly-hung tail has its black end out in the air.

Thickness is *not* a reliable tell here. Measuring vertical run-length says the
06:14 tail was thickest near its tip, because the tail is diagonal there and a
vertical slice cuts across it at an angle. The fur direction does not lie.

**The window is sized for *motion*, not for the resting pose, and is symmetric.**
Two bugs surfaced when the tail was moved out from under the body:

- A rotating layer sweeps a wider box than it covers at rest. The tail's pivot is
  ~209 px from its far corner and the animator swings it up to 25.25° while
  walking (`|tailBaseDeg| + tailSwayDeg × 1.25`, worst case over the poses in
  `behaviour.ts`), which is ±89 px — against a flat 34 px margin. The extent
  calculation now swings each layer's corners through `sweepDeg` and takes the
  union, and `MOTION_MARGIN` covers only the non-rotating motions.
- The cat turns around by mirroring the root (`root.scale.x = facing`), so
  anything reaching out on one side reaches just as far on the other half the
  time. The window is now sized to the wider side and the root centred, so the
  tail cannot clip by walking the other way.

Both were latent before — the old tail barely cleared the body, so the clipping
was small enough to miss.

**Downscaling filter decides how much of the face survives.** The art comes off
the sheet at ~2.8× its drawn size, and the importer originally reduced it with a
plain area average. At that ratio a box filter visibly mushes fine detail — the
whiskers, the philtrum and the line of the mouth all went to a blur.
`resample()` now uses a **Catmull-Rom** kernel, widened to the output's Nyquist
limit so it still suppresses what it is decimating away. The nostrils, whisker
pads and iris rings are all visibly sharper, with no ringing halo at the alpha
edge (measured: *fewer* very-dark fringe pixels than the box filter, 8 vs 12).

**Do not pick the filter with a sharpness metric.** Mean |laplacian| over the
opaque interior rates the box filter *higher* (40.3 vs 36.3) — it is counting the
aliasing the box filter leaves behind as if it were detail. Judge against the
source at 8×.

**Cut-out joins are hidden by dissolving the OUTLINE, not by fading a band.**
Two cut-outs laid over each other meet along a hard alpha edge, and that edge
reads as a seam however carefully the pieces are positioned — it is the one thing
in the composite a real photograph never has.

The obvious fix is to fade every pixel below a line. **Do not do this.** It hides
the join and takes whatever is drawn there with it: on this art the fade started
just under the nose and erased the cat's mouth, whisker pads and chin, leaving a
white blur. What actually reads as a seam is the *boundary*, not the fur inside
it.

`dissolveEdgeBelow()` fades by **distance to the layer's own edge** instead:
pixels within `band` of the outline dissolve into the chest, while the mouth sits
40-odd pixels inside and keeps every pixel it had. `from` only ramps the effect
in with row, so there is no visible line across the face where the band begins.
Smoothstep on both axes — a linear ramp still shows a line, because the eye picks
up the discontinuity in the *rate* of change.

Two more things make it safe rather than lucky:

- **Placement does half the work.** The head sits over the chest with its white
  chin lined up on the body's white bib, so the two whites meet and the eye has
  no tonal step to catch on. Dissolving a mismatched join would only blur it.
- **The fade must not overhang the parent.** A dissolved pixel with nothing
  behind it fades into the desktop and bites a hole in the cat's outline.
  `assertDissolveCovered()` compares alpha before against after and **throws** if
  any pixel it actually touched lacks opaque body behind it — comparing rather
  than re-deriving keeps the check honest if the fade ever changes shape.
  Measured: dissolving from 0.72 of the head's height leaves 11 pixels
  overhanging the shoulder, from 0.6 leaves 215 (312 at the shipped band),
  from 0.78 and below none.
  **Verified by deliberately setting 0.6 and watching it throw.**

`from` is bounded on both sides, and the window is narrow. Too low and it
reaches the overhanging cheek, as above. Too high and it takes the chin: the chin
tapers to a narrow wedge, so it is never far from the outline and the fade
reaches it easily — which is what flattens the mouth into a white blur. The
shipped 0.88 with a wider band keeps the chin's form while the outline still
dissolves rather than ending on a line. Compare against `dissolve: none` when
retuning: the hard arc under the chin is obvious, and it is the thing this is
for.

**A layer can have a resting angle.** The tail art is one fixed curve, so where
it points is not something `position` can fix: laid flat it crosses the body's
lower edge at a shallow angle and pinches into a notch, while angled down it
drapes off the rump. `rotationDeg` in the manifest sets that, `cat.ts` applies it,
and `animation.ts` captures it as `tailRestRotation` and **adds** the pose sway to
it rather than overwriting it — the same pattern as `headRestY` and `rootRestY`.

The alternative was folding 24° into every `tailBaseDeg` in the POSES table. That
needs no new code but puts an art-alignment constant in five rows that are
supposed to read as *how the cat feels*, which is exactly the separation worth
keeping.

**Blinking swaps the whole head texture.** The art sheet supplies a complete
eyes-closed head that matches the open one exactly, which beats floating eyelids
over a face that already has eyes. Two consequences are handled in code:
the importer resamples the closed head to the open head's *exact* dimensions (so
the head does not jump mid-blink), and the hit-test mask swaps with the texture
(the two cut-outs differ slightly in outline). `HitTester.add()` therefore stores
the caller's part object **by reference**.

---

## Platform findings (the expensive ones)

These are all measured, not theorised. Each cost real time to find.

**1. `setIgnoreMouseEvents(true, {forward: true})` must be called after the window
is shown.** Calling it in the `BrowserWindow` constructor silently forwards
nothing: on Windows the forwarding works by subclassing the child HWND that hosts
the web contents, and that HWND does not exist yet at construction time.
*Symptom:* the cat ignores the cursor for roughly the first 15 seconds of its
life, then starts working. *Measured:* 0/4 cold hovers registered before the fix,
16/16 after. It is now called inside `ready-to-show`, after `showInactive()`.

**2. `SetCursorPos` does not fire `WH_MOUSE_LL`.** Electron's mousemove
forwarding is implemented with a low-level mouse hook, so a test harness that
moves the cursor with `SetCursorPos` generates **zero** forwarded events and the
whole click-through scheme looks broken when it is fine. Use `SendInput`.
This sent me down a long false trail — including writing a minimal Electron repro
that "reproduced" a bug that did not exist.

**3. The x64 `INPUT` struct must be exactly 40 bytes.** `uint type` + 4 bytes
padding + 32-byte `MOUSEINPUT`. Adding extra padding fields makes `SendInput`
return 0 with `ERROR_INVALID_PARAMETER` (87) and move nothing, silently. Always
check the return value.

**4. Pixi v8 under a strict CSP needs two settings**, both of which avoid
loosening the policy:
- `import 'pixi.js/unsafe-eval'` — Pixi builds shader/uniform sync code with
  `new Function`, which `script-src 'self'` forbids.
- `loadTextures.config.preferWorkers = false` — Pixi decodes images in a worker
  built from a `blob:` URL, which `worker-src` (falling back to `script-src`)
  blocks.

**5. Pixi v8 deprecates `addChild` on a `Sprite`.** Layers must be a `Container`
holding a `Sprite`, not nested Sprites. This also happens to be what the spec
asks for, and it keeps the sprite's local space equal to its texture space.

**6. Windows 11 rounds every window's corners**, which clips a transparent
sprite. `roundedCorners: false`.

**7. Alpha mask resolution is a real trade, and full resolution wins.** Started
at quarter-resolution as the spec suggested. Averaging alpha into each cell
**erodes** anything thinner than a cell — a 4px-wide ear tip stopped being
clickable while plainly drawn on screen, and whiskers would go the same way.
Max-pooling fixes the erosion but **dilates** by up to a cell, which closed the
14px gap between the cat's ears to about 6px. Full resolution avoids the choice
entirely and costs 83 KB on the placeholder art — 71 KB on the 220 px cat that
shipped — with an identical single-index lookup. If art ever grows enough to matter, max-pool down — being generous about
the outline is the right way to be wrong for a click target.

**8. The sheet's body cut-out has the cat's own tail baked into it**, curled
around the front-left. Composited with the separate tail layer, the cat plainly
has two tails. It has to be cut out — and *where* you cut matters: cutting along
the tail's **top edge** removes it cleanly but leaves a hollow, because the
haunch behind the tail does not exist in the image. Cutting along the tail's
**centre-line** keeps its upper half, which reads as the haunch's underside and
leaves a convex, natural silhouette. The seam is hand-traced in
`BODY_TAIL_SEAM` (import-art.mjs), in the body island's own pixels. Expect the
same problem with any photo-derived sheet: pieces overlap in the source pose.

**9. Screen capture of a transparent, DWM-composited window is noisy.**
`Graphics.CopyFromScreen` (BitBlt) produces transient bright specks that are not
on screen and not in the assets. Verified by capturing a still cat five times:
0–1 specks per frame, appearing and vanishing at random. Do not diagnose
rendering from a single capture.

**10. A locked workstation makes GUI tests lie, and `OpenInputDesktop` will not
tell you.** On the secure desktop `GetCursorPos` fails with `ACCESS_DENIED` (5)
and `SendInput` goes nowhere, so a test that locks partway through reports
plausible-looking nonsense rather than failing. This produced a phantom "drag only
moved 270 of 400px" result.

**Guard on `GetCursorPos` itself.** `OpenInputDesktop` succeeding is *not* proof
the desktop is usable: after this session flipped from RDP to console it returned
a valid handle while `GetCursorPos` still failed with 5, because the calling
thread was left on a stale desktop. `SetThreadDesktop` cannot rescue it either —
it fails with `ERROR_BUSY` (170) once the thread owns any window, which a
PowerShell host does. The only fix is a fresh process; the only reliable probe is
the call you actually depend on. Also hold the display awake with
`SetThreadExecutionState`.

**11. `PrintWindow` captures a locked desktop; screenshots do not.**
`PrintWindow(hwnd, dc, PW_RENDERFULLCONTENT)` renders a transparent,
always-on-top window straight from its own DWM surface, and it works while the
workstation is locked — which is when `CopyFromScreen`, `SendInput` and
`GetCursorPos` all fail (finding 10). It does not need the window focused,
on-screen, or unobscured. Two caveats: the result comes back **flattened and
opaque** (alpha is gone, transparent areas read as black, so it cannot be used to
check for edge haloing), and the window must be found by geometry — marshalling
`GetWindowTextW` into a `StringBuilder` from PowerShell comes back with only the
first character of the title. Matching on size + `WS_EX_LAYERED` is reliable. **This is the way to get
a live look at the cat when the machine keeps locking.**

**12. Hardware acceleration is fine.** No flicker on the transparent window
across 254 consecutive sampled frames — the ring pixel was byte-identical every
time. `app.disableHardwareAcceleration()` is **not** needed here.

---

## Measured results

**Performance** (16 logical cores; "% of one core"):

| | idle / sitting | walking |
|---|---|---|
| placeholder art, 310×380 window, 7 layers | 23.5% | 36.2% |
| **real art, 580×414 window, 4 layers** | **12.4%**¹ | **32.6%**¹ (peak 47.6) |
| real art capped to 30 fps *(measured, not shipped)* | ~15.5%¹ | ~21.5%¹ |

¹ the real-art figures were measured at a 409×409 window, before the tail was
moved out from under the body, and then the window grew to 580×414 — expect a
little more than the table says. All of it predates the 2026-08-21 resize to a
220 px cat in a 436×316 window, which cuts the composited area by about 40% and
should pull every figure back down; not re-measured. The 30 fps row was measured on the placeholder build; the ratio should hold. Memory ~410 MB across
4 processes. The cat renders at 60 fps; `app.ticker.maxFPS = 30` in
`renderer/src/main.ts` roughly a third off both figures and is invisible for
motion this slow. Not applied — it was never asked for.

**Animation** (against a still backdrop, cursor parked away):
- Breathing: ear tips travel 10–11px, period 3.87s / 4.71s → 0.21–0.26 Hz.
  Spec asks ~2% at ~0.25 Hz. ✅
- Blink: 20 blinks in 120s, intervals 3.7–8.1s (mean 5.9, σ 1.37), duration
  ~132ms. Spec asks 120ms at random 3–8s. ✅
- Ear twitch (placeholder art): 7 in 110s, intervals 9.3–14.6s, never both ears
  at once. ✅
- Walk: 41.7–42.9 px/s against a 42 px/s target; stops exactly at
  `workArea.width − window.width`. ✅
- Idle motion is 0.2% of pixels changed per 100ms frame, peak 1.1% — alive but
  not distracting.

**Hit testing:**
- 10/10 agreement between the drawn pixel and the hit test on the placeholder,
  8/9 on the real art (the miss is a soft fur edge, where "faintly tinted" and
  "≥50% opaque" legitimately disagree).
- Tracks animation: with the cursor **motionless** for 592 samples, the drawn
  pixel flipped 18 times and the hit test flipped 15 times with it — 98%
  agreement. That is the breathing sweeping the head's crown across a fixed
  point.

**Window clearance** — `npm run check:clearance`, which walks the real transform
chain against `assets/cat.json` (root mirror, body breath, head lift, walk bob,
tail swinging ±26° about its −24° rest, both facings) and exits non-zero if any
opaque pixel leaves the window. Closest approach is **9.3 px** on the current 220 px cat, and was **5.9 px** on the
300 px one. It went up because `MOTION_MARGIN` is a constant 24 px that was
deliberately not scaled down with the art, while two of the three motions it
covers did shrink. Before the tail was moved out from under the body it overhung
by up to 55 px on the mirrored side.

The binding case is not the tail: it is the top of the head, on a deep sleeping
breath plus a walk bob plus the lift the cat gets while held. That is the
combination to re-check if any of those numbers move.

Both figures are unchanged by the dissolve, which is the point: it only touches
alpha near the head's lower outline, and every one of those pixels has opaque
body behind it.

**Clickable silhouette** (every window pixel transformed into each layer's own
space, the way `HitTester` does, and compared against what is drawn): of 65,876
drawn pixels, **0** are unclickable more than 3 px from the outline. The 188 that
are lie on the soft fur fringe, where "faintly tinted" and "≥50% opaque"
legitimately disagree. This is what proves feathering the head did not punch a
hole in the hit test.

**Shell:** click-through activation 6/6, drag/monitor/on-top 8/8, tray
Hide→Show→Quit 4/4 with zero orphaned processes, no white flash across 122 frames
sampled through startup.

---

## Open items

**Ear twitch is off**, and the sheet's standalone ears do not fix it.
`earLeft`/`earRight` are `Container | null` in `cat.ts`; `animation.ts` skips the
twitch when they are absent. Two things were measured before giving up on the
easy route:

- **The standalone ears are a different render from the ears on the head.**
  Template-matching each one over the head (best offset by mean |ΔRGB| over the
  ear's opaque pixels) lands at (20, 5) and (238, 5) with **~40 per channel** of
  residual — alignment is near-perfect (99% of ear pixels land on opaque head
  pixels) but the fur detail does not match. Dropping them on would show a tonal
  seam at rest.
- **The head has no dome under its ears to rotate against.** The top edge rises
  from the forehead (row ~67, columns ~140–290 of a 418px head) out to the ear
  tips at the top corners; below the ears is face, not skull. Cutting the ears
  off leaves a notch, and rotating a replacement ear 13° about its base opens
  that notch into a visible hole.

So restoring the twitch means *painting* dome under the ears — real image-editor
work, not a crop. Worth flagging to whoever owns the art before spending time on
it: a sheet whose heads are **ear-less domes**, with the ears supplied separately
from the same render, would make this trivial and is a cheap thing to ask the
generator for.

**The four standalone eyes are unused, on purpose.** The sheet supplies open and
closed eye pairs, but the blink already swaps the whole head, which matches
tonally by construction and needs no registration. The eye pieces would only earn
their keep for something the spec does not ask for (eye tracking / looking
around).

**Cross-monitor drag at different DPI is still untested.** Both monitors on this
machine were at 100%, and the second one has since been disconnected. The drag
path avoids DIP conversion by construction and `displays.ts` re-asserts window
size on `display-metrics-changed`, but that is reasoning, not a test. If the new
workstation has mixed scaling, this is the one thing worth exercising first.

**Phase 3 proper is not built.** What exists imports an already-cut, already-
transparent sheet. The spec's pipeline — background removal from the four JPGs,
preserving whiskers — has not been started, and the spec asks that the tool
choice be flagged before implementing. Note the current sheet needed no matting
at all, so that question never came up.

**`scripts/make-placeholder.mjs` has been deleted.** It generated the Phase 2
placeholder cat, was superseded by `import-art.mjs`, and was referenced by no npm
script. It is in git history if the placeholder is ever wanted back.

**A contact shadow under the chin was tried and rejected.** The head and chest
read as one white mass, so a drop shadow to separate them looked worth having.
Built it — head alpha, dropped and blurred, clipped to the body, parented to the
head so it tracks — and it is **invisible even at 0.85 opacity**. The reason is
geometric: the head sits flush on the chest, so its silhouette has almost nothing
to cast onto, and the head's own sprite covers all but a thin fringe of what the
shadow does produce. Not worth a layer, a blur and three tuning parameters. If
this comes up again, the measurement to check first is how much of the shadow
falls *outside* the caster's own silhouette.

**Deferred by the spec, do not build:** fullscreen-app detection, settings UI,
multiple cats, sound, click reactions.

**Launch-on-startup is built** and is no longer deferred: a "Run at startup"
checkbox in the tray menu, backed by `app.setLoginItemSettings` in
`main/startup.ts` — the per-user Run key on Windows, so there is no settings file
of ours. It is disabled in development, where `process.execPath` is
`node_modules`' electron.exe, so the only way to exercise it end to end is an
installed `npm run dist` build.

---

## Testing notes

Verification was done with PowerShell + Win32 P/Invoke driving the real desktop.
Those scripts lived in a session temp directory and **do not travel** — but the
techniques are the reusable part:

- **Find the pet window** by enumerating top-level windows for the Electron PIDs.
  `Process.MainWindowHandle` is 0 for it, because it is `skipTaskbar` and never
  focused. Match on **size + `WS_EX_LAYERED`**, not on the title: reading
  `GetWindowTextW` into a `StringBuilder` from PowerShell came back as `"D"`.
- **Capture the cat with `PrintWindow(hwnd, dc, PW_RENDERFULLCONTENT)`** rather
  than a screenshot. It works on a locked workstation and needs no backdrop
  window, so it is the fastest way to see what is actually on screen. It returns
  a flattened opaque image, so use `preview.png` for anything about alpha edges.
  See finding 11.
- **Read click-through state directly** from `GetWindowLong(hwnd, GWL_EXSTYLE)`
  and testing `WS_EX_TRANSPARENT` (0x20). This is what `setIgnoreMouseEvents`
  toggles, and it is a far better probe than inferring from behaviour.
- **Drive the cursor with `SendInput`** (see finding 2), and glide in small steps
  rather than teleporting.
- **Put a solid-colour window behind the cat** before measuring anything optical.
  The window is transparent, so without a still backdrop you are measuring the
  desktop. Make it wider than the display — the cat walks, and anything the
  window overhangs reads as silhouette.
- **Re-anchor every measurement to the window's current rect.** The cat walks off
  on its own; a test that computes coordinates once will silently drift.
- **Compare "drawn pixel" against "hit-test result" at the same instant** to
  verify hit testing. Sampling both with a motionless cursor while the cat
  breathes is what proves the mask follows the animation.

The importer writes `assets/preview.png`, a composite of every layer at its
resting transform. Use it to check pivots without launching the app.

**Draw the layer outlines when a join looks wrong.** Compositing the cat with each
layer's alpha edge stroked in its own colour, plus a cross at each pivot, turns
"the head looks off" into "the head is sitting over the shoulder, 40 px left of
the chest" in one look. That is what found both of the alignment bugs.

**Rotate by inverse mapping, never by scattering.** Walking source pixels into a
rotated destination leaves a sieve of holes. This bit twice — once in the preview
compositor and once in a verification script, where it produced 907 phantom
"holes" in the hit test that were purely an artifact of the check.

For anything with more than one plausible answer — where the tail attaches, say —
**render a grid of candidates into one image** and pick from it, instead of
tuning one number at a time. Extract the layout helpers from `import-art.mjs`
into a throwaway script, composite each candidate into a cell, and look once.

And for anything geometric — does the tail stay inside the window? — **walk the
real transform chain in a script** (root mirror → body breath → tail rotation)
and report the closest approach to an edge in pixels. That is a check that can be
re-run after any art change, which eyeballing a preview is not.
