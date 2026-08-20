import type { Application } from 'pixi.js'

/**
 * Keeps the canvas backing store matched to the display's scale factor.
 *
 * When the window is dragged onto a monitor with different DPI, its size in CSS
 * pixels does not change, so no resize event fires — but devicePixelRatio does
 * change, and the canvas is left rendering at the old density (blurry going to
 * a denser monitor, wastefully oversampled coming back). A matchMedia query on
 * the current dppx is the only thing that reliably fires on the change, and it
 * has to be re-created each time because the query itself names the old ratio.
 */
export function trackPixelRatio(app: Application): void {
  let query: MediaQueryList | null = null

  const update = (): void => {
    app.renderer.resolution = window.devicePixelRatio
    app.renderer.resize(window.innerWidth, window.innerHeight)

    query?.removeEventListener('change', update)
    query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    query.addEventListener('change', update)
  }

  update()
}
