import { contextBridge, ipcRenderer } from 'electron'

// The entire IPC surface. Window management stays in main, animation stays in
// the renderer. Only three things cross: the hit-test toggle, the drag
// lifecycle, and walking — which has to, because the cat walks by moving the
// real window and only main may do that.
const cat = {
  /** Called only when the hit-test result changes, not every frame. */
  setInteractive: (interactive: boolean): void =>
    ipcRenderer.send('cat:set-interactive', interactive),
  startDrag: (): void => ipcRenderer.send('cat:drag-start'),
  endDrag: (): void => ipcRenderer.send('cat:drag-end'),

  /** Walking: the renderer asks for a whole-pixel move of the window. */
  walkStep: (dx: number): void => ipcRenderer.send('cat:walk-step', dx),
  /** Main could not move any further that way, so turn around. */
  onWalkBlocked: (handler: () => void): void => {
    ipcRenderer.on('cat:walk-blocked', () => handler())
  }
}

contextBridge.exposeInMainWorld('cat', cat)

export type CatApi = typeof cat
