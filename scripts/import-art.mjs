// Turns a cut-out art sheet into the layered PNGs and manifest the app loads.
//
// The sheet is one image holding every body part on a transparent background,
// already separated with gaps between the pieces. This script finds those
// pieces, trims them, scales them to the target height, and writes the layer
// PNGs plus cat.json. Nothing here runs at app runtime.
//
// Background removal was not needed: the supplied sheet already carries a real
// alpha channel with the fur and whiskers intact, so the matting-model question
// the spec raises never came up. If a future sheet arrives with a painted
// background, that step belongs here, ahead of findPieces().
//
// The sheet lives in pic/, which is not in the repository — assets/ is committed
// instead. This script is therefore a no-op on a checkout without the art; see
// docs/PROGRESS.md for why the art is held outside git.
//
// Run: node scripts/import-art.mjs [path-to-sheet.png]

import { deflateSync, inflateSync } from 'node:zlib'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = join(ROOT, 'assets')
const DEFAULT_SHEET = join(ROOT, 'pic', 'cat-sheet.png')

// ------------------------------------------------------------------ PNG i/o

const CRC_TABLE = new Int32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  CRC_TABLE[n] = c
}
function crc32(buf) {
  let c = ~0
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return ~c >>> 0
}
function chunk(type, data) {
  const out = Buffer.alloc(data.length + 12)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}

function encodePng(rgba, width, height) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const raw = Buffer.alloc(height * (width * 4 + 1))
  for (let y = 0; y < height; y++) {
    const dst = y * (width * 4 + 1)
    raw[dst] = 0
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, dst + 1)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

/**
 * Minimal 8-bit RGBA decoder — enough for the sheets we import, and for the
 * layers this script writes. Exported for check-clearance.mjs, which reads them
 * back; one PNG codec in the repository is enough.
 */
export function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG')
  let pos = 8
  let width = 0
  let height = 0
  const idat = []
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString('ascii', pos + 4, pos + 8)
    const body = buf.subarray(pos + 8, pos + 8 + len)
    if (type === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      if (body[8] !== 8 || body[9] !== 6) {
        throw new Error(`need 8-bit RGBA, got depth ${body[8]} colour type ${body[9]}`)
      }
      if (body[12] !== 0) throw new Error('interlaced PNGs are not supported')
    } else if (type === 'IDAT') {
      idat.push(body)
    } else if (type === 'IEND') break
    pos += 12 + len
  }

  const data = inflateSync(Buffer.concat(idat))
  const stride = width * 4
  const out = Buffer.alloc(height * stride)
  let prev = Buffer.alloc(stride)
  let p = 0
  for (let y = 0; y < height; y++) {
    const filter = data[p++]
    const line = Buffer.from(data.subarray(p, p + stride))
    p += stride
    for (let i = 0; i < stride; i++) {
      const a = i >= 4 ? line[i - 4] : 0
      const b = prev[i]
      const c = i >= 4 ? prev[i - 4] : 0
      switch (filter) {
        case 1: line[i] = (line[i] + a) & 255; break
        case 2: line[i] = (line[i] + b) & 255; break
        case 3: line[i] = (line[i] + ((a + b) >> 1)) & 255; break
        case 4: {
          const pa = Math.abs(b - c)
          const pb = Math.abs(a - c)
          const pc = Math.abs(a + b - 2 * c)
          line[i] = (line[i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255
          break
        }
      }
    }
    line.copy(out, y * stride)
    prev = line
  }
  return { width, height, rgba: out }
}

// -------------------------------------------------------------- find pieces

const ALPHA_THRESHOLD = 40

/**
 * Labels every island of opaque pixels. Pieces are extracted by island rather
 * than by bounding box: the boxes on the sheet overlap slightly, so a box crop
 * drags in a slice of whatever sits next to it (a whisker, an ear tip).
 */
function findPieces(sheet) {
  const { width, height, rgba } = sheet
  const label = new Int32Array(width * height).fill(-1)
  const pieces = []
  const stack = []

  for (let start = 0; start < width * height; start++) {
    if (label[start] !== -1 || rgba[start * 4 + 3] <= ALPHA_THRESHOLD) continue
    const id = pieces.length
    let minX = width
    let minY = height
    let maxX = 0
    let maxY = 0
    let area = 0
    stack.push(start)
    label[start] = id
    while (stack.length) {
      const i = stack.pop()
      const x = i % width
      const y = (i / width) | 0
      area++
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      if (x > 0 && label[i - 1] === -1 && rgba[(i - 1) * 4 + 3] > ALPHA_THRESHOLD) { label[i - 1] = id; stack.push(i - 1) }
      if (x < width - 1 && label[i + 1] === -1 && rgba[(i + 1) * 4 + 3] > ALPHA_THRESHOLD) { label[i + 1] = id; stack.push(i + 1) }
      if (y > 0 && label[i - width] === -1 && rgba[(i - width) * 4 + 3] > ALPHA_THRESHOLD) { label[i - width] = id; stack.push(i - width) }
      if (y < height - 1 && label[i + width] === -1 && rgba[(i + width) * 4 + 3] > ALPHA_THRESHOLD) { label[i + width] = id; stack.push(i + width) }
    }
    pieces.push({ id, area, minX, minY, maxX, maxY })
  }
  return { label, pieces }
}

/** Cuts one island out of the sheet, trimmed to its own bounds. */
function extract(sheet, label, piece) {
  const w = piece.maxX - piece.minX + 1
  const h = piece.maxY - piece.minY + 1
  const rgba = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const src = (piece.minY + y) * sheet.width + (piece.minX + x)
      if (label[src] !== piece.id) continue // a neighbouring piece; leave it clear
      const s = src * 4
      const d = (y * w + x) * 4
      rgba[d] = sheet.rgba[s]
      rgba[d + 1] = sheet.rgba[s + 1]
      rgba[d + 2] = sheet.rgba[s + 2]
      rgba[d + 3] = sheet.rgba[s + 3]
    }
  }
  return { width: w, height: h, rgba }
}

/**
 * Distance from every opaque pixel to the nearest transparent one, in pixels.
 * Two-pass chamfer; anything off the edge of the image counts as transparent.
 */
function edgeDistance(img) {
  const w = img.width
  const h = img.height
  const far = w + h
  const d = new Int32Array(w * h)
  for (let i = 0; i < w * h; i++) d[i] = img.rgba[i * 4 + 3] >= 128 ? far : 0
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x])
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (d[i]) d[i] = Math.min(d[i], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1, at(x + 1, y - 1) + 1)
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x
      if (d[i]) d[i] = Math.min(d[i], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1, at(x - 1, y + 1) + 1)
    }
  }
  return d
}

/**
 * Dissolves a layer's OUTLINE into whatever it is lying on, across the lower
 * part of its own art, leaving the interior untouched.
 *
 * The obvious version of this - fade every pixel below a line - hides the join
 * but takes whatever is drawn there with it. On this art that was the cat's
 * mouth, which is not a trade worth making. What actually reads as a seam is
 * the boundary, not the fur inside it, so the fade is driven by distance to the
 * layer's own edge: pixels within `band` of the outline dissolve, while the
 * mouth sits well inside and keeps every pixel it had.
 *
 * `from` is a fraction of the layer's height and only ramps the effect in, so
 * there is no visible line across the face where the band starts either.
 * `band` is in final (post-scale) pixels, because it is a decision about how
 * soft the join should look on screen.
 */
function dissolveEdgeBelow(img, from, band) {
  const w = img.width
  const h = img.height
  const dist = edgeDistance(img)
  const y0 = Math.round(from * h)
  const out = { width: w, height: h, rgba: new Uint8Array(img.rgba) }
  for (let y = y0; y < h; y++) {
    const t = (y - y0) / Math.max(1, h - 1 - y0)
    const strength = t * t * (3 - 2 * t)
    for (let x = 0; x < w; x++) {
      const e = Math.min(1, dist[y * w + x] / band)
      const keep = e * e * (3 - 2 * e)
      const i = (y * w + x) * 4 + 3
      out.rgba[i] = Math.round(img.rgba[i] * (1 - strength * (1 - keep)))
    }
  }
  return out
}

/**
 * Throws unless every pixel the dissolve actually touched has opaque parent art
 * behind it. A dissolved pixel with nothing behind it fades into the desktop and
 * takes a bite out of the cat's outline - much harder to spot in a preview than
 * it is to check here. Comparing before against after rather than re-deriving
 * which pixels were touched keeps this honest if the fade ever changes shape.
 */
function assertDissolveCovered(name, layer, parent, before, after) {
  const ox = layer.position[0] * parent.image.width - layer.pivot[0] * before.width
  const oy = layer.position[1] * parent.image.height - layer.pivot[1] * before.height
  let outside = 0
  for (let y = 0; y < before.height; y++) {
    for (let x = 0; x < before.width; x++) {
      const i = (y * before.width + x) * 4 + 3
      if (before.rgba[i] - after.rgba[i] < 2) continue
      const px = Math.round(ox + x)
      const py = Math.round(oy + y)
      const covered =
        px >= 0 && py >= 0 && px < parent.image.width && py < parent.image.height &&
        parent.image.rgba[(py * parent.image.width + px) * 4 + 3] >= 40
      if (!covered) outside++
    }
  }
  if (outside > 0) {
    throw new Error(
      `"${name}" dissolves ${outside} pixels that hang off "${layer.parent}". Start the ` +
        `dissolve lower, narrow the band, or move the layer inboard - as it stands the ` +
        `fade would eat a hole in the cat's outline.`
    )
  }
}

/**
 * Downscale with a Catmull-Rom kernel rather than a plain area average.
 *
 * The art comes off the sheet at roughly 2.8x the size it is drawn at, and how
 * that reduction is done decides how much of the cat's face survives. A box
 * filter - averaging the source pixels that fall inside each output pixel - is
 * the softest reasonable choice, and at this ratio it visibly mushes the fine
 * detail: the whiskers, the philtrum and the line of the mouth all go to a
 * blur. Catmull-Rom's negative lobes hold those edges together, and its wider
 * support gives better rejection of the frequencies that would otherwise alias.
 *
 * Judged by eye against the source at 8x, on the mouth and on the eyes. Do not
 * try to pick the filter with a sharpness metric: mean |laplacian| rates the box
 * filter HIGHER, because it is counting the aliasing the box filter leaves
 * behind as if it were detail.
 *
 * Colour is resampled with alpha PREMULTIPLIED throughout: weighting straight
 * RGBA drags the colour of transparent pixels into the edge, which shows up as
 * a dark halo around every layer.
 */

/** Mitchell-Netravali family; B=0, C=0.5 is Catmull-Rom. */
function mitchell(x, b, c) {
  const t = Math.abs(x)
  const t2 = t * t
  const t3 = t2 * t
  if (t < 1) return ((12 - 9 * b - 6 * c) * t3 + (-18 + 12 * b + 6 * c) * t2 + (6 - 2 * b)) / 6
  if (t < 2) {
    return ((-b - 6 * c) * t3 + (6 * b + 30 * c) * t2 + (-12 * b - 48 * c) * t + (8 * b + 24 * c)) / 6
  }
  return 0
}

/**
 * For each output sample along one axis, which input samples feed it and with
 * what weight. Downscaling widens the kernel to the OUTPUT's Nyquist limit --
 * without that the filter is too narrow to suppress what it is decimating away,
 * and the result aliases.
 */
function axisWeights(srcN, dstN) {
  const ratio = dstN / srcN
  const kernelScale = ratio < 1 ? 1 / ratio : 1
  const support = 2 * kernelScale
  const rows = []
  for (let i = 0; i < dstN; i++) {
    const centre = (i + 0.5) / ratio - 0.5
    const lo = Math.max(0, Math.ceil(centre - support))
    const hi = Math.min(srcN - 1, Math.floor(centre + support))
    const idx = []
    const wts = []
    let total = 0
    for (let sample = lo; sample <= hi; sample++) {
      const weight = mitchell((sample - centre) / kernelScale, 0, 0.5)
      if (weight === 0) continue
      idx.push(sample)
      wts.push(weight)
      total += weight
    }
    for (let k = 0; k < wts.length; k++) wts[k] /= total
    rows.push({ idx, wts })
  }
  return rows
}

function scale(img, factor) {
  return resample(img, Math.max(1, Math.round(img.width * factor)), Math.max(1, Math.round(img.height * factor)))
}

function resample(img, w, h) {
  const sw = img.width
  const sh = img.height

  const pre = new Float32Array(sw * sh * 4)
  for (let i = 0; i < sw * sh; i++) {
    const a = img.rgba[i * 4 + 3] / 255
    pre[i * 4] = img.rgba[i * 4] * a
    pre[i * 4 + 1] = img.rgba[i * 4 + 1] * a
    pre[i * 4 + 2] = img.rgba[i * 4 + 2] * a
    pre[i * 4 + 3] = img.rgba[i * 4 + 3]
  }

  // Separable: horizontal into a full-height strip, then vertical.
  const across = axisWeights(sw, w)
  const strip = new Float32Array(w * sh * 4)
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < w; x++) {
      const { idx, wts } = across[x]
      let r = 0, g = 0, b = 0, a = 0
      for (let k = 0; k < idx.length; k++) {
        const src = (y * sw + idx[k]) * 4
        const t = wts[k]
        r += pre[src] * t
        g += pre[src + 1] * t
        b += pre[src + 2] * t
        a += pre[src + 3] * t
      }
      const dst = (y * w + x) * 4
      strip[dst] = r
      strip[dst + 1] = g
      strip[dst + 2] = b
      strip[dst + 3] = a
    }
  }

  const down = axisWeights(sh, h)
  const out = new Uint8Array(w * h * 4)
  const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v)
  for (let y = 0; y < h; y++) {
    const { idx, wts } = down[y]
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0
      for (let k = 0; k < idx.length; k++) {
        const src = (idx[k] * w + x) * 4
        const t = wts[k]
        r += strip[src] * t
        g += strip[src + 1] * t
        b += strip[src + 2] * t
        a += strip[src + 3] * t
      }
      // The kernel's negative lobes can push a value past the legal range;
      // clamping is what keeps that from wrapping into a bright or dark speck.
      const alpha = clamp(a)
      const un = alpha > 0 ? 255 / alpha : 0
      const dst = (y * w + x) * 4
      out[dst] = Math.round(clamp(r * un))
      out[dst + 1] = Math.round(clamp(g * un))
      out[dst + 2] = Math.round(clamp(b * un))
      out[dst + 3] = Math.round(alpha)
    }
  }
  return { width: w, height: h, rgba: out }
}

// ------------------------------------------------------------------- layout
//
// Where each piece lives on the sheet, and how the pieces hang together.
//
// `search` is a rectangle on the SOURCE sheet; the largest island inside it is
// that layer. Rectangles beat exact coordinates here because the generator
// leaves generous gaps, and they make it obvious what to change if the sheet
// is ever regenerated.
//
// `pivot` is the hinge, and `position` is where that hinge sits on the parent,
// both as fractions so they survive rescaling. Fractions of the layer's own
// trimmed size for pivot; of the PARENT's trimmed size for position.

const SHEET_LAYOUT = {
  body: { search: [0, 320, 900, 1020] },
  head: { search: [640, 0, 1100, 440] },
  headClosed: { search: [1100, 0, 1536, 460] },
  tail: { search: [900, 700, 1536, 1020] }
}

/**
 * How far the tail can rotate from rest, either way, in degrees.
 *
 * The animator sets the tail's rotation to
 *   tailBaseDeg + sin(phase) * tailSwayDeg * (1 + 0.25 * sin(slow drift))
 * so the worst case for a pose is |tailBaseDeg| + tailSwayDeg * 1.25. Over the
 * poses in behaviour.ts that peaks at 25.25 degrees while walking. Rounded up,
 * because a tail that clips at the window edge is far more noticeable than a
 * few wasted pixels. Keep this in step with the POSES table.
 */
const TAIL_SWEEP_DEG = 26

/**
 * The tail's resting angle. The art is one fixed curve, so where it points is
 * not something position alone can fix: laid down flat the tail crosses the
 * body's lower edge at a shallow angle and pinches into a notch, while angled
 * down it drapes off the rump the way a loafing cat's tail does. Negative is
 * counter-clockwise, which drops the free end. The animator sways around this,
 * it does not replace it.
 */
const TAIL_REST_DEG = -24

/**
 * Overall cat height in the window, in final pixels. The brief asked for
 * ~300 px, which read as bigger than wanted on screen.
 *
 * Everything downstream is derived from this, so changing it is the one knob
 * for the cat's size - but the constants below that are also in FINAL pixels
 * have to be re-checked against it. HEAD_DISSOLVE.band scales with it;
 * MOTION_MARGIN deliberately does not. Both say why.
 */
const TARGET_HEIGHT = 220

/**
 * How the head's outline is dissolved into the chest. See dissolveEdgeBelow().
 *
 * `from` is bounded on BOTH sides, and the window is narrow:
 *
 * - Too low and it reaches the head's lower right, which overhangs the body's
 *   shoulder; dissolving there fades the cat's cheek into the desktop.
 *   assertDissolveCovered() enforces this, so moving the head without revisiting
 *   the number fails loudly. Measured: 0.72 dissolves 11 pixels with no body
 *   behind them, 0.6 dissolves 215, 0.78 and below none.
 * - Too high and the chin goes. The chin tapers to a narrow wedge, so it is
 *   never far from the outline and the fade reaches it easily - which is what
 *   flattens the mouth into a white blur.
 *
 * 0.88 keeps the chin's form while starting the fade above the cheeks, and the
 * wider band makes up for the later start so the outline still dissolves rather
 * than ending on a line.
 *
 * `band` is how far in from the outline the fade reaches, in final pixels. The
 * 16 was tuned on the 300 px cat, so it is scaled rather than held constant: a
 * fixed band reaches proportionally further into a smaller head, and the chin is
 * what pays for that.
 */
const HEAD_DISSOLVE = { from: 0.88, band: Math.round((16 * TARGET_HEIGHT) / 300) }

const COMPOSITION = {
  // Ground contact: the root sits where the cat meets the desk.
  body: { pivot: [0.5, 1.0], position: [0, 0], parent: null },
  // Over the chest, not the shoulder. Lining the head's white chin up with the
  // body's white bib is what sells the join - the two whites meet, so the eye
  // has no tonal step to catch on. The pivot is the base of the ruff, so the
  // head hinges where a neck would.
  head: {
    pivot: [0.5, 0.93],
    position: [0.66, 0.33],
    parent: 'body',
    dissolve: HEAD_DISSOLVE
  },
  // The pivot is the tail's BASE, and which end that is has to be read off the
  // art rather than guessed. On this sheet the base is the right-hand end: its
  // fur radiates from a point, the way a cut does, while the left end is dark
  // and rounds off the way a real tip does. Getting this backwards puts the
  // black tip against the body and the cut end waving in the air, which is
  // exactly what it looks like - a tail on upside down.
  //
  // Drawn behind the body, which is what makes the placement work: the base is
  // tucked well inside the silhouette and only the sweep past the rump shows,
  // so there is no cut edge to hide and the tail reads as emerging from behind
  // the haunch. Tucking it inboard also keeps the window narrow - every extra
  // pixel is one the compositor redraws for a transparent, always-on-top
  // surface.
  tail: {
    pivot: [0.95, 0.58],
    position: [0.26, 0.57],
    parent: 'body',
    behind: true,
    rotationDeg: TAIL_REST_DEG,
    sweepDeg: TAIL_SWEEP_DEG
  }
}

/**
 * Slack for the motions that do not rotate: the body's breath (about 3% of its
 * height, growing upward off the ground contact and carrying the head with it),
 * the walk bob, and the head lift while the cat is held. Those stack to about
 * 17 px at the top of the ears, measured on the assembled cat; the rest is
 * headroom for the soft alpha edge on photo-derived fur, which clips visibly
 * long before the last opaque pixel does.
 *
 * The tail is NOT covered here - it swings far too wide for a constant, so its
 * sweep is measured from TAIL_SWEEP_DEG where the extent is computed.
 *
 * Measured on the 300 px cat and deliberately NOT scaled with TARGET_HEIGHT:
 * two of the three motions it covers (the walk bob, the head lift while held)
 * are fixed pixel counts in behaviour.ts and do not shrink with the art. The
 * margin only buys transparent pixels at the top of the window, so erring
 * generous is the cheap direction.
 */
const MOTION_MARGIN = 24

// --------------------------------------------------------------- composition

function originInRoot(name, layers) {
  const layer = layers[name]
  const base = layer.parent ? originInRoot(layer.parent, layers) : [0, 0]
  const parent = layer.parent ? layers[layer.parent] : null
  const px = parent ? layer.position[0] * parent.image.width : 0
  const py = parent ? layer.position[1] * parent.image.height : 0
  return [
    base[0] + px - layer.pivot[0] * layer.image.width,
    base[1] + py - layer.pivot[1] * layer.image.height
  ]
}

function softShadow(width, height) {
  const rgba = new Uint8Array(width * height * 4)
  const cx = width / 2
  const cy = height / 2
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const d = Math.hypot((x + 0.5 - cx) / (width / 2), (y + 0.5 - cy) / (height / 2))
      if (d >= 1) continue
      rgba[(y * width + x) * 4 + 3] = Math.round(0.34 * (1 - d * d) * 255)
    }
  }
  return { width, height, rgba }
}

function main() {
  const sheetPath = process.argv[2] || DEFAULT_SHEET

  // pic/ is NOT in the repository; the generated assets/ is committed instead,
  // and it is what the app loads. `predev`/`prebuild` run this script on every
  // build, so on a checkout without the art there is nothing to import — skip
  // and leave the committed assets/ alone rather than failing the build.
  if (!existsSync(sheetPath)) {
    if (!existsSync(join(OUT_DIR, 'cat.json'))) {
      throw new Error(
        `no art sheet at ${sheetPath} and no generated assets/cat.json either — ` +
          'the app has nothing to load. Restore one of the two.'
      )
    }
    console.log(`no art sheet at ${sheetPath}`)
    console.log('using the committed assets/ as-is; nothing to import.')
    return
  }

  console.log(`sheet: ${sheetPath}`)
  const sheet = decodePng(readFileSync(sheetPath))
  console.log(`  ${sheet.width}x${sheet.height}`)

  const { label, pieces } = findPieces(sheet)
  console.log(`  ${pieces.length} islands found`)

  const cut = {}
  for (const [name, spec] of Object.entries(SHEET_LAYOUT)) {
    const [x0, y0, x1, y1] = spec.search
    const inside = pieces.filter(
      (p) => p.minX >= x0 && p.maxX <= x1 && p.minY >= y0 && p.maxY <= y1 && p.area > 2000
    )
    if (!inside.length) throw new Error(`no island found for "${name}" in [${spec.search}]`)
    inside.sort((a, b) => b.area - a.area)
    cut[name] = extract(sheet, label, inside[0])
    console.log(
      `  ${name.padEnd(10)} ${String(cut[name].width).padStart(4)}x${String(cut[name].height).padEnd(4)} ` +
        `from (${inside[0].minX},${inside[0].minY})`
    )
  }

  // Scale everything by one factor so the assembled cat hits the target height.
  // Measured on the untrimmed assembly: body height plus however far the head
  // rises above it.
  const headRise = COMPOSITION.head.pivot[1] * cut.head.height - COMPOSITION.head.position[1] * cut.body.height
  const assembled = cut.body.height + Math.max(0, headRise)
  const factor = TARGET_HEIGHT / assembled
  console.log(`\n  assembled height ${Math.round(assembled)} px -> scaling by ${factor.toFixed(3)}`)

  const layers = {}
  for (const [name, spec] of Object.entries(COMPOSITION)) {
    layers[name] = { ...spec, image: scale(cut[name], factor) }
  }

  // The blink swaps the whole head. The sheet supplies a complete eyes-closed
  // head, which is both simpler and better looking than floating a pair of
  // eyelids over a face that already has eyes on it.
  //
  // It is resampled to exactly the open head's size. The two are separate
  // renders and come off the sheet a few pixels apart; forcing them to the same
  // dimensions keeps one pivot valid for both, so the head does not jump when
  // the cat blinks. The ~1% aspect change that costs is invisible.
  let headClosed = resample(cut.headClosed, layers.head.image.width, layers.head.image.height)

  // Dissolve the head's outline into the chest instead of ending it on a cut
  // edge. Checked, not assumed: the fade is only safe where the body backs it.
  for (const [name, layer] of Object.entries(layers)) {
    if (!layer.dissolve) continue
    const { from, band } = layer.dissolve
    const dissolved = dissolveEdgeBelow(layer.image, from, band)
    assertDissolveCovered(name, layer, layers[layer.parent], layer.image, dissolved)
    layer.image = dissolved
    if (name === 'head') headClosed = dissolveEdgeBelow(headClosed, from, band)
  }

  // Extent of the assembly in root space, so the window can be sized to fit.
  // A layer that rotates sweeps a wider box than it covers at rest, so its
  // corners are swung through the whole range rather than measured once.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const name of Object.keys(layers)) {
    const layer = layers[name]
    const [ox, oy] = originInRoot(name, layers)
    const { width: w, height: h } = layer.image
    const hingeX = ox + layer.pivot[0] * w
    const hingeY = oy + layer.pivot[1] * h
    const rest = layer.rotationDeg ?? 0
    const sweep = layer.sweepDeg ?? 0
    for (let deg = rest - sweep; deg <= rest + sweep; deg += 2) {
      const rad = (deg * Math.PI) / 180
      const cos = Math.cos(rad)
      const sin = Math.sin(rad)
      for (const [cx, cy] of [[ox, oy], [ox + w, oy], [ox, oy + h], [ox + w, oy + h]]) {
        const dx = cx - hingeX
        const dy = cy - hingeY
        const rx = hingeX + dx * cos - dy * sin
        const ry = hingeY + dx * sin + dy * cos
        minX = Math.min(minX, rx)
        maxX = Math.max(maxX, rx)
        minY = Math.min(minY, ry)
        maxY = Math.max(maxY, ry)
      }
    }
  }

  const shadow = softShadow(Math.round(layers.body.image.width * 1.1), Math.round(layers.body.image.width * 0.3))
  minX = Math.min(minX, -shadow.width / 2)
  maxX = Math.max(maxX, shadow.width / 2)
  minY = Math.min(minY, -shadow.height / 2)
  maxY = Math.max(maxY, shadow.height / 2)

  // The cat turns around by mirroring the root (root.scale.x = facing), so
  // anything reaching out on one side reaches just as far on the other half the
  // time. Sizing to the wider side and centring the root keeps the tail inside
  // the window whichever way the cat faces.
  const half = Math.ceil(Math.max(-minX, maxX)) + MOTION_MARGIN
  const width = half * 2
  const height = Math.ceil(maxY - minY) + MOTION_MARGIN * 2
  const root = [half, Math.round(-minY) + MOTION_MARGIN]

  mkdirSync(OUT_DIR, { recursive: true })
  const write = (file, img) => writeFileSync(join(OUT_DIR, file), encodePng(img.rgba, img.width, img.height))

  write('shadow.png', shadow)
  const manifest = {
    window: { width, height },
    root,
    layers: [
      {
        name: 'shadow',
        file: 'shadow.png',
        parent: null,
        pivot: [Math.round(shadow.width / 2), Math.round(shadow.height / 2)],
        position: [0, 0],
        silhouette: false
      }
    ]
  }

  for (const name of ['body', 'tail', 'head']) {
    const layer = layers[name]
    write(`${name}.png`, layer.image)
    const parent = layer.parent ? layers[layer.parent] : null
    const entry = {
      name,
      file: `${name}.png`,
      parent: layer.parent,
      pivot: [
        Math.round(layer.pivot[0] * layer.image.width),
        Math.round(layer.pivot[1] * layer.image.height)
      ],
      position: parent
        ? [Math.round(layer.position[0] * parent.image.width), Math.round(layer.position[1] * parent.image.height)]
        : [0, 0],
      silhouette: true
    }
    if (layer.behind) entry.behind = true
    if (layer.rotationDeg) entry.rotationDeg = layer.rotationDeg
    if (name === 'head') {
      write('head-closed.png', headClosed)
      entry.closedFile = 'head-closed.png'
    }
    manifest.layers.push(entry)
  }

  // Parents must be written before their children so the app can build the
  // tree in one pass.
  const order = { shadow: 0, body: 1, tail: 2, head: 3 }
  manifest.layers.sort((a, b) => order[a.name] - order[b.name])

  writeFileSync(join(OUT_DIR, 'cat.json'), `${JSON.stringify(manifest, null, 2)}\n`)

  // The cat's own face, centred in a square, at whatever size is asked for.
  // Used for the tray and for the app icon that ends up on the Start Menu and
  // the installer. Both come off the FULL-RESOLUTION cut-out rather than the
  // scaled layer: the app icon is bigger than the head is drawn on screen, and
  // scaling the small one up would be soft for no reason.
  const faceIcon = (size) => {
    const fit = size / Math.max(cut.head.width, cut.head.height)
    const face = scale(cut.head, fit)
    const rgba = new Uint8Array(size * size * 4)
    const offX = Math.floor((size - face.width) / 2)
    const offY = Math.floor((size - face.height) / 2)
    for (let y = 0; y < face.height; y++) {
      for (let x = 0; x < face.width; x++) {
        const dy = y + offY
        const dx = x + offX
        if (dx < 0 || dy < 0 || dx >= size || dy >= size) continue
        const d = (dy * size + dx) * 4
        const src = (y * face.width + x) * 4
        rgba[d] = face.rgba[src]
        rgba[d + 1] = face.rgba[src + 1]
        rgba[d + 2] = face.rgba[src + 2]
        rgba[d + 3] = face.rgba[src + 3]
      }
    }
    return { width: size, height: size, rgba }
  }

  write('tray.png', faceIcon(32))
  // 256 is the size electron-builder needs to derive a Windows .ico from a PNG.
  write('icon.png', faceIcon(256))

  console.log(`\n  extent in root space: x ${Math.round(minX)}..${Math.round(maxX)}, y ${Math.round(minY)}..${Math.round(maxY)}`)
  console.log(`  window ${width}x${height}, root at (${root[0]},${root[1]})`)

  // Debug composite: every layer drawn at its resting transform, so pivots can
  // be checked without launching the app.
  const preview = new Uint8Array(width * height * 4)

  /**
   * Draws one layer, optionally rotated about a hinge given in its own pixels.
   * Rotation walks destination pixels and samples the source rather than the
   * other way round: scattering source pixels into a rotated destination leaves
   * a sieve of holes.
   */
  const draw = (img, ox, oy, deg = 0, hinge = [0, 0]) => {
    const rad = (deg * Math.PI) / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    const corners = [[0, 0], [img.width, 0], [0, img.height], [img.width, img.height]].map(([x, y]) => {
      const dx = x - hinge[0]
      const dy = y - hinge[1]
      return [ox + hinge[0] + dx * cos - dy * sin, oy + hinge[1] + dx * sin + dy * cos]
    })
    const x0 = Math.floor(Math.min(...corners.map((c) => c[0])))
    const x1 = Math.ceil(Math.max(...corners.map((c) => c[0])))
    const y0 = Math.floor(Math.min(...corners.map((c) => c[1])))
    const y1 = Math.ceil(Math.max(...corners.map((c) => c[1])))
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const dx = Math.round(px + root[0])
        const dy = Math.round(py + root[1])
        if (dx < 0 || dy < 0 || dx >= width || dy >= height) continue
        // Undo the rotation to find which source pixel lands here.
        const ex = px - ox - hinge[0]
        const ey = py - oy - hinge[1]
        const sx = Math.round(ex * cos + ey * sin + hinge[0])
        const sy = Math.round(-ex * sin + ey * cos + hinge[1])
        if (sx < 0 || sy < 0 || sx >= img.width || sy >= img.height) continue
        const s = (sy * img.width + sx) * 4
        const a = img.rgba[s + 3] / 255
        if (a <= 0) continue
        const d = (dy * width + dx) * 4
        for (let c = 0; c < 3; c++) preview[d + c] = Math.round(img.rgba[s + c] * a + preview[d + c] * (1 - a))
        preview[d + 3] = Math.round(255 * a + preview[d + 3] * (1 - a))
      }
    }
  }
  // Same order the app paints in: a `behind` layer goes immediately before the
  // parent it hides under, so the preview cannot disagree with the real thing.
  const drawOrder = []
  for (const name of ['body', 'tail', 'head']) {
    if (layers[name].behind) continue
    const behind = Object.keys(layers).filter((n) => layers[n].behind && layers[n].parent === name)
    drawOrder.push(...behind, name)
  }

  draw(shadow, -shadow.width / 2, -shadow.height / 2)
  for (const name of drawOrder) {
    const layer = layers[name]
    const [ox, oy] = originInRoot(name, layers)
    const hinge = [layer.pivot[0] * layer.image.width, layer.pivot[1] * layer.image.height]
    draw(layer.image, ox, oy, layer.rotationDeg ?? 0, hinge)
  }
  writeFileSync(join(OUT_DIR, 'preview.png'), encodePng(preview, width, height))
  console.log('  wrote assets/preview.png (debug composite)')
}

// Only run the import when this file IS the command being run. check-clearance.mjs
// imports it for the decoder, and importing it must not rebuild the art.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
