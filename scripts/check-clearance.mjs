// Checks that the cat cannot clip the edge of its own window.
//
// The window is sized by import-art.mjs from the art's resting extent plus
// margins, and the cat then moves inside it: the root mirrors and bobs, the body
// breathes, the head drops and lifts, the tail sweeps. Whether all of that still
// fits is arithmetic over the manifest, so it is worth checking rather than
// eyeballing - a tail that clips only at the ends of its swing is easy to miss
// in a preview and obvious once the cat is on the desktop.
//
// It walks the same transform chain the renderer builds and reports how close
// any opaque pixel gets to a window edge, over the extremes of every pose in
// behaviour.ts. Nothing here runs at app runtime.
//
// Run:  node scripts/check-clearance.mjs [assets-dir]
//
// The optional directory is what makes this useful on art that is no longer
// checked out: point it at an older assets/ (`git show HEAD:assets/... > dir/`)
// to compare a change against what it replaced.

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodePng } from './import-art.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ASSETS = process.argv[2] || join(ROOT, 'assets')

const DEG = Math.PI / 180

// ------------------------------------------------------------------- the poses
//
// The extremes of the POSES table in renderer/src/behaviour.ts, and of the
// constants in animation.ts. Keep these in step with it; nothing enforces it.
//
// Testing every combination of these is deliberately pessimistic. The animator
// eases between poses, so the deepest breath (sleep) and the walk bob cannot
// actually peak together - but a bound that holds for combinations the cat can
// never strike is a bound that survives the pose table being retuned.

/** 1 ± the largest breathScale. Sleep breathes deepest. */
const BREATH = [1 - 0.03, 1 + 0.03]
/** headDropPx: negative lifts the head (dragged), positive drops it (sleep). */
const HEAD_DROP = [-3, 16]
/** bobPx while walking. */
const BOB = [0, 5]
/** The cat turns around by mirroring the root, so both facings must fit. */
const FACING = [1, -1]
/**
 * How far the tail swings from its resting angle, either way. Same number as
 * TAIL_SWEEP_DEG in import-art.mjs, which uses it to size the window in the
 * first place - this is the check that it was enough.
 */
const TAIL_SWEEP_DEG = 26

// --------------------------------------------------------------------- outline
//
// Only the layers' outline pixels can be the closest thing to a window edge, and
// dropping the interior is what keeps this a couple of seconds rather than a
// minute.

const OPAQUE = 128

function outlinePixels(img) {
  const { width: w, height: h, rgba } = img
  const solid = (x, y) => x >= 0 && y >= 0 && x < w && y < h && rgba[(y * w + x) * 4 + 3] >= OPAQUE
  const pts = []
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!solid(x, y)) continue
      if (!solid(x - 1, y) || !solid(x + 1, y) || !solid(x, y - 1) || !solid(x, y + 1)) {
        pts.push([x, y])
      }
    }
  }
  return pts
}

// ------------------------------------------------------------------- the chain
//
// Pixi applies a container's transform as
//   translate(position) * rotate * scale * translate(-pivot)
// so a point q in a layer's own texture pixels arrives in its parent's space at
// position + R*S*(q - pivot). The chain is short enough to write out by hand,
// which is the point: what is being modelled stays visible.
//
//   layer (pivot, position, tail rotation, head drop)
//     -> body  (pivot, breathing on scale.y)
//        -> root (mirrored for facing, lifted by the bob) -> window pixels

function toWindow(point, layer, layers, manifest, pose) {
  const { breath, headDrop, bob, facing, tailDeg } = pose
  const [rootX, rootY] = manifest.root

  let x = point[0] - layer.pivot[0]
  let y = point[1] - layer.pivot[1]

  if (layer.name === 'tail') {
    const a = (layer.rotationDeg ?? 0) * DEG + tailDeg
    const cos = Math.cos(a)
    const sin = Math.sin(a)
    ;[x, y] = [x * cos - y * sin, x * sin + y * cos]
  }

  x += layer.position[0]
  y += layer.position[1]
  // animation.ts sets head.position.y = rest + headDropPx.
  if (layer.name === 'head') y += headDrop

  if (layer.parent === 'body') {
    const body = layers.get('body')
    x -= body.pivot[0]
    y = (y - body.pivot[1]) * breath
  } else if (layer.name === 'body') {
    // Its own pivot came off above; the breath is what is left.
    y *= breath
  }

  // The shadow only ever scales DOWN (settleShadow), so its resting size is its
  // worst case and there is nothing to apply here.

  return [rootX + facing * x, rootY - bob + y]
}

// ------------------------------------------------------------------------ main

const manifest = JSON.parse(readFileSync(join(ASSETS, 'cat.json'), 'utf8'))
const layers = new Map(manifest.layers.map((l) => [l.name, l]))

// Every layer that can be the outermost pixel, plus the blink's other texture -
// the two heads do not have identical outlines.
const targets = []
for (const layer of manifest.layers) {
  targets.push({ layer, pixels: outlinePixels(decodePng(readFileSync(join(ASSETS, layer.file)))) })
  if (layer.closedFile) {
    const closed = decodePng(readFileSync(join(ASSETS, layer.closedFile)))
    targets.push({ layer, pixels: outlinePixels(closed), as: layer.closedFile })
  }
}

const { width: windowW, height: windowH } = manifest.window
let worst = Infinity
let worstCase = null

const tailAngles = []
for (let d = -TAIL_SWEEP_DEG; d <= TAIL_SWEEP_DEG; d++) tailAngles.push(d * DEG)

for (const facing of FACING) {
  for (const breath of BREATH) {
    for (const bob of BOB) {
      for (const headDrop of HEAD_DROP) {
        for (const { layer, pixels, as } of targets) {
          // Only the tail's own angle matters; sweeping it for every layer would
          // multiply the work by 53 for identical answers.
          const angles = layer.name === 'tail' ? tailAngles : [0]
          for (const tailDeg of angles) {
            const pose = { breath, headDrop, bob, facing, tailDeg }
            for (const point of pixels) {
              const [wx, wy] = toWindow(point, layer, layers, manifest, pose)
              const clearance = Math.min(wx, wy, windowW - wx, windowH - wy)
              if (clearance < worst) {
                worst = clearance
                worstCase = {
                  layer: as ?? layer.file,
                  at: [Math.round(wx), Math.round(wy)],
                  facing,
                  breath,
                  headDrop,
                  bob,
                  tailDeg: Math.round(tailDeg / DEG)
                }
              }
            }
          }
        }
      }
    }
  }
}

console.log(`assets:  ${ASSETS}`)
console.log(`window:  ${windowW}x${windowH}, root at (${manifest.root[0]},${manifest.root[1]})`)
console.log(`closest opaque pixel to a window edge: ${worst.toFixed(1)} px`)
console.log(`worst case: ${JSON.stringify(worstCase)}`)

if (worst < 0) {
  console.error(
    '\nThe cat clips its own window. Either widen the margins in import-art.mjs ' +
      '(MOTION_MARGIN for the motions that do not rotate, TAIL_SWEEP_DEG for the ' +
      'tail) and re-run `npm run assets`, or pull the pose that reaches furthest ' +
      'back in behaviour.ts.'
  )
  process.exit(1)
}
