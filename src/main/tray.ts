import { BrowserWindow, Menu, Tray, nativeImage } from 'electron'
import { join } from 'node:path'
import { assetsDir } from './assets'
import { canOpenAtLogin, opensAtLogin, setOpensAtLogin } from './startup'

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
        {
          label: 'Run at startup',
          type: 'checkbox',
          enabled: canOpenAtLogin(),
          checked: canOpenAtLogin() && opensAtLogin(),
          click: (item) => {
            setOpensAtLogin(item.checked)
            // Rebuild from what the OS reports rather than trusting the click:
            // if the write was refused the tick goes back where it was.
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
