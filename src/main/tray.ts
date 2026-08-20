import { BrowserWindow, Menu, Tray, nativeImage } from 'electron'
import { join } from 'node:path'
import { assetsDir } from './assets'

/**
 * The app has no window chrome and is not in the taskbar, so the tray menu is
 * the only way to quit it.
 */
export function createTray(win: BrowserWindow): Tray {
  const icon = nativeImage.createFromPath(join(assetsDir(), 'tray.png'))
  const tray = new Tray(icon)
  tray.setToolTip('Now Now')

  const render = (): void => {
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: win.isVisible() ? 'Hide' : 'Show',
          click: () => {
            if (win.isVisible()) win.hide()
            else win.showInactive()
            render()
          }
        },
        { type: 'separator' },
        { label: 'Quit', role: 'quit' }
      ])
    )
  }

  render()
  win.on('show', render)
  win.on('hide', render)

  return tray
}
