import type { Cat } from './cat'
import type { Pose } from './behaviour'

/**
 * Everything that moves a sprite. behaviour.ts decides which pose the cat is
 * in; this eases towards it and layers the continuous motions on top.
 *
 * None of this changes the alpha masks. The silhouette changes shape because
 * the sprites rotate and scale, and the hit test resolves that through each
 * sprite's transform. The one texture swap — the blink — is inside the head,
 * so it cannot change the outline either.
 */

const DEG = Math.PI / 180

/** How fast pose changes are followed. Higher is snappier. */
const POSE_EASE_RATE = 2.5

const BLINK_DURATION_S = 0.12
const BLINK_GAP_S: readonly [number, number] = [3, 8]

const TWITCH_DURATION_S = 0.18
const TWITCH_GAP_S: readonly [number, number] = [9, 26]
const TWITCH_DEG = 13

/** Steps per second while walking. */
const BOB_HZ = 2.2

const randomBetween = (min: number, max: number): number => min + Math.random() * (max - min)

/** Frame-rate independent exponential ease towards a target. */
const approach = (current: number, target: number, rate: number, dt: number): number =>
  current + (target - current) * (1 - Math.exp(-rate * dt))

type NumericPoseKey = Exclude<keyof Pose, 'eyesClosed'>

const NUMERIC_KEYS: readonly NumericPoseKey[] = [
  'breathHz',
  'breathScale',
  'tailBaseDeg',
  'tailSwayDeg',
  'tailHz',
  'headDropPx',
  'bobPx'
]

export class Animator {
  private readonly headRestY: number
  private readonly rootRestY: number
  /** Set from the manifest in cat.ts; the sway is measured from here. */
  private readonly tailRestRotation: number

  /** The pose actually being rendered, chasing the one behaviour asked for. */
  private readonly eased: Record<NumericPoseKey, number>

  private elapsed = 0
  private breathPhase = 0
  private tailPhase = 0
  private bobPhase = 0

  private blinkIn: number
  private blinkFor = 0

  private twitchIn: number
  private twitchFor = 0
  private twitchEar: 'left' | 'right' = 'left'

  constructor(
    private readonly cat: Cat,
    initial: Pose
  ) {
    this.headRestY = cat.head.position.y
    this.rootRestY = cat.root.position.y
    this.tailRestRotation = cat.tail.rotation
    this.eased = Object.fromEntries(NUMERIC_KEYS.map((k) => [k, initial[k]])) as Record<
      NumericPoseKey,
      number
    >
    this.blinkIn = randomBetween(...BLINK_GAP_S)
    this.twitchIn = randomBetween(...TWITCH_GAP_S)
  }

  update(dt: number, pose: Pose, facing: 1 | -1): void {
    this.elapsed += dt
    for (const key of NUMERIC_KEYS) {
      this.eased[key] = approach(this.eased[key], pose[key], POSE_EASE_RATE, dt)
    }

    this.breathe(dt)
    this.swayTail(dt)
    this.bob(dt)
    this.blink(dt, pose.eyesClosed)
    this.twitchEars(dt, pose.eyesClosed)

    this.cat.head.position.y = this.headRestY + this.eased.headDropPx
    // The body's pivot is its ground contact, so mirroring the root turns the
    // cat around on the spot rather than sliding it sideways.
    this.cat.root.scale.x = facing

    this.settleShadow()
  }

  private breathe(dt: number): void {
    this.breathPhase += 2 * Math.PI * this.eased.breathHz * dt
    this.cat.body.scale.y = 1 + Math.sin(this.breathPhase) * this.eased.breathScale
  }

  private swayTail(dt: number): void {
    // Two slow drifts at frequencies that share no common period with the sway
    // itself, so the tail never settles into a countable rhythm.
    const rate = this.eased.tailHz * (1 + 0.22 * Math.sin(this.elapsed * 0.41))
    const amplitude = this.eased.tailSwayDeg * (1 + 0.25 * Math.sin(this.elapsed * 0.27))

    this.tailPhase += 2 * Math.PI * rate * dt
    // Added to the resting angle, not written over it: the art hangs at an
    // angle of its own and the pose says how far from there the tail swings.
    this.cat.tail.rotation =
      this.tailRestRotation + (this.eased.tailBaseDeg + Math.sin(this.tailPhase) * amplitude) * DEG
  }

  private bob(dt: number): void {
    this.bobPhase += 2 * Math.PI * BOB_HZ * dt
    // abs() so both halves of the stride push the cat up, not up then down.
    this.cat.root.position.y = this.rootRestY - Math.abs(Math.sin(this.bobPhase)) * this.eased.bobPx
  }

  private blink(dt: number, held: boolean): void {
    if (held) {
      this.blinkIn = randomBetween(...BLINK_GAP_S)
      this.blinkFor = 0
      this.setEyes(true)
      return
    }

    if (this.blinkFor > 0) {
      this.blinkFor -= dt
    } else {
      this.blinkIn -= dt
      if (this.blinkIn <= 0) {
        this.blinkFor = BLINK_DURATION_S
        this.blinkIn = randomBetween(...BLINK_GAP_S)
      }
    }

    this.setEyes(this.blinkFor > 0)
  }

  private setEyes(closed: boolean): void {
    const { blink } = this.cat
    blink.sprite.texture = closed ? blink.closed : blink.open
    // The two textures do not have identical outlines, so the hit test's mask
    // has to change with them.
    const mask = closed ? blink.closedMask : blink.openMask
    if (blink.part && mask) blink.part.mask = mask
  }

  private twitchEars(dt: number, asleep: boolean): void {
    // Art whose ears are part of the head has nothing separate to twitch.
    const { earLeft, earRight } = this.cat
    if (!earLeft || !earRight) return

    if (this.twitchFor > 0) {
      this.twitchFor -= dt
      // Half a sine over the twitch: flick out and back, no snap at either end.
      const progress = 1 - Math.max(this.twitchFor, 0) / TWITCH_DURATION_S
      const angle = Math.sin(progress * Math.PI) * TWITCH_DEG * DEG
      // Ears hinge at their base, so they flick outwards from the head.
      if (this.twitchEar === 'left') earLeft.rotation = -angle
      else earRight.rotation = angle
      return
    }

    earLeft.rotation = 0
    earRight.rotation = 0
    if (asleep) return

    this.twitchIn -= dt
    if (this.twitchIn <= 0) {
      // One ear at a time — a cat swivelling both together looks mechanical.
      this.twitchEar = Math.random() < 0.5 ? 'left' : 'right'
      this.twitchFor = TWITCH_DURATION_S
      this.twitchIn = randomBetween(...TWITCH_GAP_S)
    }
  }

  private settleShadow(): void {
    // The shadow is the cat's contact with the desk. It tightens as the chest
    // rises and shrinks as the cat lifts off during a stride; without that it
    // reads as a sticker printed underneath rather than a shadow.
    const lift = this.rootRestY - this.cat.root.position.y
    const breath = this.cat.body.scale.y - 1
    const contact = 1 - Math.min(lift / 160, 0.2) - breath * 0.8

    this.cat.shadow.scale.set(contact)
    this.cat.shadow.alpha = contact
  }
}
