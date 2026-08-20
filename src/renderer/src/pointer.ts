import type { Application } from 'pixi.js'
import type { HitTester } from './hit-test'

/**
 * ~30 Hz, per the spec. The hit test itself is cheap, but each state change is
 * an IPC round trip and a window-style change in main, so there is no point
 * running it per frame.
 */
const HIT_TEST_HZ = 30
const HIT_TEST_INTERVAL_MS = 1000 / HIT_TEST_HZ

/**
 * Drives the click-through toggle and dragging from the renderer side.
 *
 * The window starts click-through with mousemove forwarded, so we always know
 * where the cursor is even when the window ignores it. We only send IPC when
 * the over-the-cat answer changes.
 *
 * Note the asymmetry this creates: mousemove arrives whether or not the window
 * is interactive, but mousedown only arrives when it is. So receiving a
 * mousedown at all already means the cursor was over an opaque pixel — the
 * drag handler needs no hit test of its own.
 */
/** What the behaviour machine wants to hear about. */
export interface PointerHandlers {
  onGrab(): void
  onRelease(): void
  /** The cursor came over the cat. */
  onHover(): void
}

export function installPointer(
  app: Application,
  hitTester: HitTester,
  handlers: PointerHandlers
): void {
  const cursor = { x: -1, y: -1, inWindow: false }
  let interactive = false
  let dragging = false
  let lastTestAt = 0

  const setInteractive = (next: boolean): void => {
    if (next === interactive) return
    interactive = next
    window.cat.setInteractive(next)
    if (next) handlers.onHover()
  }

  window.addEventListener('mousemove', (event) => {
    cursor.x = event.clientX
    cursor.y = event.clientY
    cursor.inWindow = true
  })

  // The cursor can leave the window without a final mousemove inside it.
  window.addEventListener('mouseout', (event) => {
    if (!event.relatedTarget) cursor.inWindow = false
  })

  window.addEventListener('mousedown', (event) => {
    if (event.button !== 0 || dragging) return
    dragging = true
    window.cat.startDrag()
    handlers.onGrab()
  })

  const endDrag = (): void => {
    if (!dragging) return
    dragging = false
    window.cat.endDrag()
    handlers.onRelease()
  }

  window.addEventListener('mouseup', endDrag)
  // The window follows the cursor during a drag, so the cursor cannot escape
  // it and mouseup always lands. These are belt-and-braces for the cases where
  // the window stops following: the tray hides it, or focus is yanked away.
  window.addEventListener('blur', endDrag)

  app.ticker.add(() => {
    const now = performance.now()
    if (now - lastTestAt < HIT_TEST_INTERVAL_MS) return
    lastTestAt = now

    // Staying interactive through the whole drag is deliberate; see input.ts.
    if (dragging) return

    setInteractive(cursor.inWindow && hitTester.test(cursor.x, cursor.y))
  })
}
