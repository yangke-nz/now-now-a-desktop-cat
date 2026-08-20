import { Assets, Container, Sprite, Texture } from 'pixi.js'
import { AlphaMask } from './hit-test'

/**
 * Builds the cat's container hierarchy from the manifest that scripts/ emits.
 *
 * Each layer is a Container that holds one Sprite at its origin. The container
 * carries the transform and the child layers; the sprite only draws. Pixi v8
 * deprecates parenting onto a Sprite, and splitting them also means the
 * sprite's local space stays equal to its texture space no matter what the
 * container above it is doing, which is what the hit test relies on.
 *
 * ## Pivot math
 *
 * Sprites are left at their default anchor of 0, so a layer's coordinate space
 * and its texture's pixel space are the same thing. On top of that:
 *
 *   pivot    - the hinge point, in the layer's own texture pixels
 *   position - where that hinge sits, in the PARENT's texture pixels
 *
 * Both live on the container.
 *
 * Pixi applies a container's transform as translate(position) * rotate *
 * scale * translate(-pivot), so the pivot point is what lands at `position`
 * and rotation turns about it. That is what makes an ear rotate about its base
 * instead of sliding, and it means both numbers are things you can measure
 * straight off the source images in an editor.
 *
 * The root container is positioned at the cat's ground contact point, so every
 * layer's coordinates are relative to where the cat meets the desk.
 */

interface LayerSpec {
  name: string
  file: string
  parent: string | null
  pivot: [number, number]
  position: [number, number]
  /** Whether this layer counts towards the clickable silhouette. */
  silhouette: boolean
  /**
   * Resting angle in degrees, for art whose own orientation is wrong for where
   * it hangs. The animator treats this as the layer's zero and moves around it,
   * so pose angles stay readable as "how the cat feels" rather than absorbing a
   * constant that is really about how the art was cut.
   */
  rotationDeg?: number
  /**
   * Draw this layer behind its parent's own art instead of on top of it, while
   * still inheriting the parent's transform. A cut-out tail has a blunt end
   * where it was separated from the cat; that end has to be hidden under the
   * body, and a child normally draws after its parent's sprite.
   */
  behind?: boolean
  /**
   * The alternate texture swapped in to blink. Which layer carries it depends
   * on how the art is cut: photo-derived art supplies a whole eyes-closed head,
   * so it hangs off `head`.
   */
  closedFile?: string
}

export interface Manifest {
  window: { width: number; height: number }
  root: [number, number]
  layers: LayerSpec[]
}

export interface SilhouettePart {
  sprite: Sprite
  mask: AlphaMask
}

export interface Cat {
  root: Container
  shadow: Container
  body: Container
  head: Container
  tail: Container
  /**
   * Present only when the art cuts the ears as their own layers. Photo-derived
   * heads usually arrive with the ears attached, in which case there is nothing
   * to twitch and the animator skips it.
   */
  earLeft: Container | null
  earRight: Container | null
  /** The layer the blink swaps, with a mask for each of its two textures. */
  blink: {
    sprite: Sprite
    open: Texture
    closed: Texture
    openMask: AlphaMask | null
    closedMask: AlphaMask | null
    /** The hit-test entry to keep in step, if this layer is part of the outline. */
    part: SilhouettePart | null
  }
  /**
   * Every layer that can be the outermost opaque pixel under the cursor, with
   * its alpha mask. Each mask is static; the silhouette changes shape because
   * the sprites move, and the hit test resolves that through their transforms.
   */
  silhouette: SilhouettePart[]
}

export async function loadManifest(url: string): Promise<Manifest> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`could not load ${url}: ${response.status}`)
  return response.json()
}

export async function buildCat(manifest: Manifest): Promise<Cat> {
  // Load everything up front so the cat appears in one piece rather than
  // assembling itself layer by layer on screen.
  const loaded = await Promise.all(
    manifest.layers.map(async (layer) => ({
      layer,
      texture: (await Assets.load(`./${layer.file}`)) as Texture,
      mask: layer.silhouette ? await AlphaMask.fromUrl(`./${layer.file}`) : null,
      closed: layer.closedFile ? ((await Assets.load(`./${layer.closedFile}`)) as Texture) : null,
      closedMask:
        layer.closedFile && layer.silhouette ? await AlphaMask.fromUrl(`./${layer.closedFile}`) : null
    }))
  )

  const root = new Container()
  const nodes = new Map<string, Container>()
  const sprites = new Map<string, Sprite>()
  const silhouette: SilhouettePart[] = []
  let blink: Cat['blink'] | null = null

  for (const { layer, texture, mask, closed, closedMask } of loaded) {
    const node = new Container()
    node.pivot.set(layer.pivot[0], layer.pivot[1])
    node.position.set(layer.position[0], layer.position[1])
    node.rotation = ((layer.rotationDeg ?? 0) * Math.PI) / 180

    const sprite = new Sprite(texture)
    node.addChild(sprite)

    // The manifest lists parents before their children, so this is always
    // resolvable in one pass.
    const parent = layer.parent ? nodes.get(layer.parent) : root
    if (!parent) throw new Error(`layer "${layer.name}" names a parent that is not defined yet`)
    // Index 0 is ahead of the parent's own sprite, which was added first.
    if (layer.behind) parent.addChildAt(node, 0)
    else parent.addChild(node)

    nodes.set(layer.name, node)
    sprites.set(layer.name, sprite)

    let part: SilhouettePart | null = null
    if (mask) {
      part = { sprite, mask }
      silhouette.push(part)
    }
    if (closed) {
      // The two textures have slightly different outlines, so the mask has to
      // travel with the texture or the hit test goes stale for the 120 ms the
      // cat's eyes are shut.
      blink = { sprite, open: texture, closed, openMask: mask, closedMask, part }
    }
  }

  const need = (name: string): Container => {
    const node = nodes.get(name)
    if (!node) throw new Error(`manifest is missing the "${name}" layer`)
    return node
  }

  if (!blink) throw new Error('no layer declares a closedFile, so the cat could never blink')

  return {
    root,
    shadow: need('shadow'),
    body: need('body'),
    head: need('head'),
    tail: need('tail'),
    earLeft: nodes.get('ear-l') ?? null,
    earRight: nodes.get('ear-r') ?? null,
    blink,
    silhouette
  }
}
