/**
 * The cat's behaviour state machine.
 *
 * A plain map of states to the states they may become, plus a tick function.
 * Every state except `dragged` is time-based: it runs for a random duration
 * inside its own range and then picks one of its allowed successors.
 * `dragged` is entered by input and leaves on release.
 *
 * The machine owns *what the cat is doing*; the pose table below says what
 * that looks like, and animation.ts is the only thing that touches sprites.
 */

export type State = 'idle' | 'sit' | 'walk' | 'sleep' | 'dragged'

/** How a state looks. animation.ts eases between these, so changes don't pop. */
export interface Pose {
  breathHz: number
  /** Peak extra scale on body.scale.y, e.g. 0.02 = 2%. */
  breathScale: number
  /** Resting angle of the tail, degrees. */
  tailBaseDeg: number
  /** Peak sway either side of the resting angle, degrees. */
  tailSwayDeg: number
  tailHz: number
  /** Positive drops the head towards the chest. */
  headDropPx: number
  /** Peak vertical bob, for the walk cycle. */
  bobPx: number
  /** Sleep holds the eyes shut; everything else blinks. */
  eyesClosed: boolean
}

const ALLOWED: Record<State, readonly State[]> = {
  idle: ['sit', 'walk', 'sleep', 'dragged'],
  sit: ['idle', 'walk', 'sleep', 'dragged'],
  walk: ['idle', 'sit', 'dragged'],
  sleep: ['idle', 'dragged'],
  dragged: ['idle']
}

/** Seconds. `dragged` is never consulted; it ends on release. */
const DURATION_S: Record<State, readonly [number, number]> = {
  idle: [4, 12],
  sit: [6, 20],
  walk: [3, 9],
  sleep: [120, 300],
  dragged: [0, 0]
}

const POSES: Record<State, Pose> = {
  //          breathHz  breathScale  tailBaseDeg  tailSwayDeg  tailHz  headDropPx  bobPx  eyesClosed
  idle: { breathHz: 0.25, breathScale: 0.02, tailBaseDeg: 0, tailSwayDeg: 7, tailHz: 0.22, headDropPx: 0, bobPx: 0, eyesClosed: false },
  sit: { breathHz: 0.22, breathScale: 0.018, tailBaseDeg: 6, tailSwayDeg: 4, tailHz: 0.16, headDropPx: 4, bobPx: 0, eyesClosed: false },
  walk: { breathHz: 0.5, breathScale: 0.012, tailBaseDeg: -14, tailSwayDeg: 9, tailHz: 0.7, headDropPx: 2, bobPx: 5, eyesClosed: false },
  sleep: { breathHz: 0.14, breathScale: 0.03, tailBaseDeg: 12, tailSwayDeg: 1.5, tailHz: 0.08, headDropPx: 16, bobPx: 0, eyesClosed: true },
  dragged: { breathHz: 0.6, breathScale: 0.015, tailBaseDeg: -6, tailSwayDeg: 14, tailHz: 0.9, headDropPx: -3, bobPx: 0, eyesClosed: false }
}

const WALK_SPEED_PX_PER_S = 42

/** Idle this long and the cat starts getting sleepy... */
const SLEEP_AFTER_S = 180
/** ...and is certain to nod off by this much later. */
const SLEEP_RAMP_S = 120

const randomBetween = (min: number, max: number): number => min + Math.random() * (max - min)
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))

/** How the renderer asks main to move the window. See main/input.ts. */
export interface WalkBridge {
  step(dx: number): void
}

export class Behaviour {
  private state: State = 'idle'
  private elapsed = 0
  private duration = 0
  private sinceInteraction = 0
  private direction: 1 | -1 = 1
  /** Sub-pixel walk distance; window positions are whole pixels. */
  private remainder = 0

  constructor(private readonly walk: WalkBridge) {
    this.begin('idle')
  }

  get current(): State {
    return this.state
  }

  get pose(): Pose {
    return POSES[this.state]
  }

  /** +1 faces the way the art is drawn, -1 mirrors it. */
  get facing(): 1 | -1 {
    return this.direction
  }

  update(dt: number): void {
    this.elapsed += dt
    this.sinceInteraction += dt

    // Being held is not on a timer — it ends when the mouse button does.
    if (this.state === 'dragged') return

    if (this.state === 'walk') this.stepWalk(dt)
    if (this.elapsed >= this.duration) this.begin(this.pickNext())
  }

  grab(): void {
    this.sinceInteraction = 0
    this.begin('dragged')
  }

  release(): void {
    this.sinceInteraction = 0
    if (this.state === 'dragged') this.begin('idle')
  }

  /** The cursor came over the cat: someone is paying attention to it. */
  noteInteraction(): void {
    this.sinceInteraction = 0
  }

  /** Main could not move the window any further this way. */
  blocked(): void {
    this.direction = this.direction === 1 ? -1 : 1
  }

  private stepWalk(dt: number): void {
    this.remainder += WALK_SPEED_PX_PER_S * this.direction * dt
    const step = Math.trunc(this.remainder)
    if (step === 0) return
    this.remainder -= step
    this.walk.step(step)
  }

  private pickNext(): State {
    const allowed = ALLOWED[this.state]

    // Sleep is never picked at random — the only way in is drifting there
    // after a long stretch with nobody touching the cat.
    if (allowed.includes('sleep')) {
      const sleepiness = clamp01((this.sinceInteraction - SLEEP_AFTER_S) / SLEEP_RAMP_S)
      if (Math.random() < sleepiness) return 'sleep'
    }

    const options = allowed.filter((s) => s !== 'sleep' && s !== 'dragged')
    return options[Math.floor(Math.random() * options.length)]
  }

  private begin(next: State): void {
    if (!ALLOWED[this.state].includes(next) && next !== this.state) {
      throw new Error(`illegal transition ${this.state} -> ${next}`)
    }

    this.state = next
    this.elapsed = 0
    this.duration = randomBetween(...DURATION_S[next])

    if (next === 'walk') {
      this.direction = Math.random() < 0.5 ? 1 : -1
      this.remainder = 0
    }
  }
}
