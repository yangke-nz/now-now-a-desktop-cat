import { BrowserWindow, ipcMain, screen } from 'electron'
import { clampIntoDisplay } from './displays'

const DRAG_POLL_MS = 16

/**
 * Owns everything that crosses the IPC boundary: the click-through toggle,
 * dragging, and walking. They live together because they interact — dragging
 * suppresses both of the others — and that is easier to see in one file than
 * spread across three.
 *
 * ## Click-through
 *
 * The window is a rectangle sized from the art manifest; the cat is a smaller
 * shape inside it, and the tail's sweep is most of the difference. The
 * renderer tests the cursor against the cat's alpha and tells us when the
 * answer flips:
 *
 *   over the cat  -> setIgnoreMouseEvents(false)          window receives clicks
 *   off the cat   -> setIgnoreMouseEvents(true, forward)  clicks fall through
 *
 * `forward: true` on the ignoring side keeps mousemove arriving in the
 * renderer, which is the only reason we ever learn the cursor came back.
 *
 * ## Dragging
 *
 * We do not use `-webkit-app-region: drag`; it fights setIgnoreMouseEvents.
 *
 * The renderer only tells us when a drag starts and ends. The positions come
 * from screen.getCursorScreenPoint() polled here, NOT from the renderer's
 * mousemove coordinates. Renderer coordinates are CSS pixels relative to the
 * window, and converting them to screen coordinates means multiplying by a
 * scale factor that changes halfway through a drag across monitors with
 * different DPI. getCursorScreenPoint() and setPosition() are both in the same
 * DIP screen space, so there is no conversion to get wrong.
 *
 * Polling rather than pumping off renderer mousemove also means the drag keeps
 * up if the cursor briefly outruns the window.
 */
export function installInputHandlers(win: BrowserWindow): void {
  let dragging = false
  let dragOffset = { x: 0, y: 0 }
  let dragTimer: NodeJS.Timeout | null = null

  const stopDrag = (): void => {
    if (!dragging) return
    dragging = false
    if (dragTimer) clearInterval(dragTimer)
    dragTimer = null
    // Only correct the position on drop. Clamping mid-drag would make the
    // window fight the cursor at display edges.
    clampIntoDisplay(win)
  }

  ipcMain.on('cat:set-interactive', (_event, interactive: boolean) => {
    if (win.isDestroyed()) return
    // Ignore while dragging: a fast drag can pull the cursor off the cat's
    // silhouette, and going click-through mid-drag drops the mouse.
    if (dragging) return

    if (interactive) win.setIgnoreMouseEvents(false)
    else win.setIgnoreMouseEvents(true, { forward: true })
  })

  ipcMain.on('cat:drag-start', () => {
    if (win.isDestroyed() || dragging) return

    const cursor = screen.getCursorScreenPoint()
    const [x, y] = win.getPosition()
    // Grab point relative to the window, so the cat doesn't jump under the
    // cursor when the drag begins.
    dragOffset = { x: cursor.x - x, y: cursor.y - y }

    dragging = true
    dragTimer = setInterval(() => {
      if (win.isDestroyed()) return stopDrag()
      const p = screen.getCursorScreenPoint()
      win.setPosition(p.x - dragOffset.x, p.y - dragOffset.y)
    }, DRAG_POLL_MS)
  })

  ipcMain.on('cat:drag-end', stopDrag)

  // Walking. The renderer decides when and how fast; main owns where that
  // lands, because keeping the cat on a real display is window management.
  ipcMain.on('cat:walk-step', (_event, dx: number) => {
    if (win.isDestroyed() || dragging || !Number.isFinite(dx) || dx === 0) return

    const bounds = win.getBounds()
    const area = screen.getDisplayMatching(bounds).workArea
    const wanted = bounds.x + dx

    // "Never worse" clamp rather than a hard one: the cat stops at the edge of
    // the display it is on, but if a drag left it hanging off the side it can
    // still walk back inwards instead of being snapped into place.
    const next =
      dx > 0
        ? Math.min(wanted, Math.max(bounds.x, area.x + area.width - bounds.width))
        : Math.max(wanted, Math.min(bounds.x, area.x))

    if (next !== wanted) win.webContents.send('cat:walk-blocked')
    if (next !== bounds.x) win.setPosition(next, bounds.y)
  })

  // Safety net: if the renderer never sends drag-end (window closed, renderer
  // crashed) the cat would follow the cursor forever.
  win.on('closed', stopDrag)
  win.on('hide', stopDrag)
}
