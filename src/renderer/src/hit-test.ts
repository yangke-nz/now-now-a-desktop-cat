import type { Container, Sprite } from 'pixi.js'
import { Point } from 'pixi.js'

/**
 * Per-pixel hit testing for the click-through window.
 *
 * ## Why not renderer.extract
 *
 * The obvious approach — render the stage, read the pixel under the cursor —
 * costs a GPU readback and a pipeline stall per test. At 30 Hz that is far more
 * expensive than the whole rest of the app. So we never touch the GPU.
 *
 * ## What we do instead
 *
 * Each layer gets an AlphaMask: its source image's alpha channel copied into a
 * plain Uint8Array once at load. A test then costs, per layer:
 *
 *   1. an axis-aligned bounding-box reject against the sprite's world bounds
 *   2. toLocal() to put the cursor in the sprite's own coordinate space
 *   3. one array lookup
 *
 * Because step 2 goes through the sprite's transform, this stays correct while
 * the cat animates: the silhouette changes because the layers rotate, scale and
 * move above their masks, and the transform resolves that. Verified by parking
 * the cursor still and watching the click-through state flip in time with the
 * breathing. A layer that swaps texture (the blink swaps the whole head) swaps
 * its mask with it, since the two cut-outs are not identical in outline.
 *
 * ## Why the mask is full resolution
 *
 * It started downsampled to a quarter on each axis. That turned out to be a bad
 * trade. Reducing a cell to the AVERAGE alpha erodes anything thinner than the
 * cell: a 4px-wide ear tip stopped being clickable while it was plainly drawn
 * on screen, and whiskers would go the same way. Reducing to the MAXIMUM fixes
 * the erosion but dilates the silhouette by up to a cell in every direction,
 * which closed the 14px gap between the cat's ears down to about 6px.
 *
 * Keeping every pixel avoids the choice entirely and costs 71 KB for the whole
 * cat as it currently stands - the sum of the silhouette layers' dimensions,
 * counting both of the blink's textures - which grows with the square of the
 * importer's TARGET_HEIGHT. The lookup is the same single array index either
 * way. If the art ever grows enough for that to
 * matter, max-pooling down is the direction to go — being generous about the
 * outline is the right way to be wrong for a click target.
 */

/** Alpha at or above this counts as solid: half-transparent edges are not. */
const OPAQUE = 128

export class AlphaMask {
  private constructor(
    private readonly alpha: Uint8Array,
    private readonly width: number,
    private readonly height: number
  ) {}

  static async fromUrl(url: string): Promise<AlphaMask> {
    const bitmap = await createImageBitmap(await (await fetch(url)).blob())
    const { width, height } = bitmap

    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('no 2d context for alpha mask')

    ctx.drawImage(bitmap, 0, 0)
    const { data } = ctx.getImageData(0, 0, width, height)
    bitmap.close()

    const alpha = new Uint8Array(width * height)
    for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3]

    return new AlphaMask(alpha, width, height)
  }

  /** @param x @param y in the texture's own pixels. */
  isOpaqueAt(x: number, y: number): boolean {
    const col = Math.floor(x)
    const row = Math.floor(y)
    if (col < 0 || row < 0 || col >= this.width || row >= this.height) return false
    return this.alpha[row * this.width + col] >= OPAQUE
  }
}

export interface Part {
  sprite: Sprite
  /** Reassigned when a layer swaps texture — see the blink in animation.ts. */
  mask: AlphaMask
}

export class HitTester {
  private readonly parts: Part[] = []
  // Reused across tests; this runs 30 times a second and should not allocate.
  private readonly scratch = new Point()

  /**
   * Holds the caller's object by reference, so a layer that swaps texture can
   * swap its mask at the same time and be seen here immediately.
   */
  add(part: Part): void {
    this.parts.push(part)
  }

  /** @param x @param y cursor position in stage coordinates (== CSS pixels). */
  test(x: number, y: number): boolean {
    for (const { sprite, mask } of this.parts) {
      if (!sprite.visible || sprite.alpha === 0) continue

      const bounds = sprite.getBounds()
      if (x < bounds.minX || x > bounds.maxX || y < bounds.minY || y > bounds.maxY) continue

      // toLocal undoes the whole parent chain's transform, so this stays right
      // under rotation and scale, not just translation.
      ;(sprite as Container).toLocal(this.scratch.set(x, y), undefined, this.scratch)

      // Layers hinge on their pivot and leave anchor at 0 (see cat.ts), so a
      // sprite's local space is already its texture's pixel space.
      if (mask.isOpaqueAt(this.scratch.x, this.scratch.y)) return true
    }
    return false
  }
}
