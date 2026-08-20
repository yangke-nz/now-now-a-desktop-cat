import { BrowserWindow, screen } from 'electron'
import { petWindowSize } from './assets'

// How much of the window must stay inside a display's work area. The cat can
// hang off an edge, but never far enough to become unreachable.
const MIN_VISIBLE = 48

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi)

/**
 * Moves the window back onto a real display if a monitor was unplugged or the
 * desktop was rearranged underneath it.
 */
export function clampIntoDisplay(win: BrowserWindow): void {
  if (win.isDestroyed()) return

  const bounds = win.getBounds()
  // getDisplayMatching returns the display with the largest overlap, falling
  // back to the nearest one when the window overlaps nothing at all.
  const area = screen.getDisplayMatching(bounds).workArea

  const x = clamp(bounds.x, area.x - bounds.width + MIN_VISIBLE, area.x + area.width - MIN_VISIBLE)
  const y = clamp(bounds.y, area.y - bounds.height + MIN_VISIBLE, area.y + area.height - MIN_VISIBLE)

  if (x !== bounds.x || y !== bounds.y) win.setPosition(Math.round(x), Math.round(y))
}

/**
 * Re-asserts the window size. Moving between monitors with different scale
 * factors can leave the window a different DIP size than it was created with.
 */
function restoreSize(win: BrowserWindow): void {
  const wanted = petWindowSize()
  const [width, height] = win.getSize()
  if (width !== wanted.width || height !== wanted.height) {
    win.setSize(wanted.width, wanted.height)
  }
}

export function watchDisplays(win: BrowserWindow): void {
  const recover = (): void => {
    if (win.isDestroyed()) return
    restoreSize(win)
    clampIntoDisplay(win)
  }

  screen.on('display-metrics-changed', recover)
  screen.on('display-added', recover)
  screen.on('display-removed', recover)
}
