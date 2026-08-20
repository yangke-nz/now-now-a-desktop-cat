// Pixi builds its shader/uniform sync code with `new Function`, which the
// renderer's Content-Security-Policy forbids. This module swaps those for
// interpreted equivalents. Slightly slower uniform uploads, and worth it to
// keep 'unsafe-eval' out of the CSP. Must be imported before the renderer is
// created, which import hoisting guarantees.
import 'pixi.js/unsafe-eval'
import { Application, loadTextures } from 'pixi.js'
import { buildCat, loadManifest } from './cat'
import { HitTester } from './hit-test'
import { Behaviour } from './behaviour'
import { Animator } from './animation'
import { installPointer } from './pointer'
import { trackPixelRatio } from './pixel-ratio'

const MANIFEST_URL = './cat.json'

async function boot(): Promise<void> {
  // Pixi decodes images in a worker built from a blob: URL, which the CSP
  // blocks. The layers are loaded once at startup, so decoding them on the
  // main thread costs nothing worth widening the policy for. The config is
  // replaced wholesale rather than patched, so the other two fields restate
  // Pixi's defaults.
  loadTextures.config = {
    preferWorkers: false,
    preferCreateImageBitmap: true,
    crossOrigin: 'anonymous'
  }

  const manifest = await loadManifest(MANIFEST_URL)

  const app = new Application()

  await app.init({
    resizeTo: window,
    // Not backgroundColor: the window itself is transparent, and anything
    // opaque here would show as a rectangle.
    backgroundAlpha: 0,
    antialias: true,
    resolution: window.devicePixelRatio,
    autoDensity: true,
    // WebGL rather than the WebGPU-first default: transparent surfaces still
    // composite inconsistently through WebGPU on some Windows drivers.
    preference: 'webgl'
  })

  document.body.appendChild(app.canvas)

  const cat = await buildCat(manifest)
  // The manifest puts the root at the cat's ground contact point.
  cat.root.position.set(manifest.root[0], manifest.root[1])
  app.stage.addChild(cat.root)

  const hitTester = new HitTester()
  for (const part of cat.silhouette) hitTester.add(part)

  // Walking moves the real window, which only main can do. The renderer says
  // how far, main decides whether that lands on a display and says so.
  const behaviour = new Behaviour({ step: (dx) => window.cat.walkStep(dx) })
  window.cat.onWalkBlocked(() => behaviour.blocked())

  const animator = new Animator(cat, behaviour.pose)

  installPointer(app, hitTester, {
    onGrab: () => behaviour.grab(),
    onRelease: () => behaviour.release(),
    onHover: () => behaviour.noteInteraction()
  })

  app.ticker.add((ticker) => {
    const dt = ticker.deltaMS / 1000
    behaviour.update(dt)
    animator.update(dt, behaviour.pose, behaviour.facing)
  })

  trackPixelRatio(app)
}

// Nothing here is recoverable: if the scene fails to build there is no cat to
// show, and the failure needs to be visible rather than a blank window.
boot().catch((error) => {
  console.error('failed to start the cat', error)
})
