import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export function assetsDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'assets') : join(app.getAppPath(), 'assets')
}

interface Manifest {
  window: { width: number; height: number }
}

let cached: Manifest | null = null

/**
 * The window is sized by the art rather than the other way round: the asset
 * script measures the cat's full extent, adds room for the tail to sway, and
 * writes the result into the manifest. Regenerating the assets resizes the
 * window with no code change, and there is one source of truth for a number
 * the renderer also needs.
 */
export function petWindowSize(): { width: number; height: number } {
  if (!cached) {
    cached = JSON.parse(readFileSync(join(assetsDir(), 'cat.json'), 'utf8')) as Manifest
  }
  return cached.window
}
