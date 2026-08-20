import { app, BrowserWindow } from 'electron'
import { createPetWindow } from './window'
import { createTray } from './tray'
import { watchDisplays, clampIntoDisplay } from './displays'
import { installInputHandlers } from './input'

// Keep a reference so the tray isn't garbage collected out from under us.
let tray: Electron.Tray | null = null

// The cat is the whole app; a second instance would be a second cat.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.whenReady().then(() => {
    const win = createPetWindow()

    installInputHandlers(win)
    watchDisplays(win)
    tray = createTray(win)

    win.once('ready-to-show', () => clampIntoDisplay(win))
  })

  // There is no dock/taskbar entry to reopen from and no document to keep
  // alive, so quitting when the window is gone is right on every platform.
  app.on('window-all-closed', () => app.quit())

  app.on('before-quit', () => {
    tray?.destroy()
    tray = null
    BrowserWindow.getAllWindows().forEach((w) => w.destroy())
  })
}
