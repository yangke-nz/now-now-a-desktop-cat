import { BrowserWindow } from 'electron'
import { join } from 'node:path'
import { petWindowSize } from './assets'

export function createPetWindow(): BrowserWindow {
  const win = new BrowserWindow({
    ...petWindowSize(),
    // Held back until 'ready-to-show' so the first paint is already the cat.
    // Showing earlier gives a white flash even with a transparent background.
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    // Windows 11 rounds the corners of every window, which would clip the
    // sprite. macOS ignores this.
    roundedCorners: false,
    // macOS: without this the first click on the cat is swallowed activating
    // the window instead of reaching the app.
    acceptFirstMouse: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  // The constructor's alwaysOnTop uses the 'floating' level, which on macOS
  // still sits below fullscreen windows and the dock. 'screen-saver' is the
  // level that actually floats over everything. On Windows both map to the
  // same topmost flag, so this is a no-op there rather than a branch.
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })

  win.once('ready-to-show', () => {
    // showInactive, not show: the cat appearing must not steal focus from
    // whatever the user is typing into.
    win.showInactive()

    // Start fully click-through. `forward: true` is load-bearing: it keeps
    // mousemove flowing to the renderer while the window ignores clicks, and
    // the renderer's mousemove is what drives the alpha hit test that decides
    // when to turn interactivity back on. Without it the window goes deaf.
    //
    // This must happen AFTER the window is shown, not in the constructor. On
    // Windows the forwarding is implemented by subclassing the child HWND that
    // hosts the web contents; that HWND does not exist yet at construction
    // time, so an early call silently forwards nothing and the cat ignores the
    // cursor for the first ~15 seconds of its life.
    win.setIgnoreMouseEvents(true, { forward: true })
  })

  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  if (rendererUrl) {
    win.loadURL(rendererUrl)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}
