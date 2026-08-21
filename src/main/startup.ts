import { app } from 'electron'

/**
 * "Run at startup", backed by the OS rather than a settings file of our own:
 * on Windows this is the per-user Run key, on macOS a login item. Nothing to
 * persist, migrate or keep in sync — and if the user turns it off in Task
 * Manager or System Settings, we read that back as off.
 */
export function opensAtLogin(): boolean {
  return app.getLoginItemSettings().openAtLogin
}

export function setOpensAtLogin(enabled: boolean): void {
  // No `path`/`args`: the default is process.execPath, which in a packaged
  // build is the installed "Now Now.exe" — exactly what we want registered.
  // See canOpenAtLogin() for why we never get here unpackaged.
  app.setLoginItemSettings({ openAtLogin: enabled })
}

/**
 * In development process.execPath is node_modules' electron.exe, so enabling
 * this would register a bare Electron — a login item that opens the default
 * "no app loaded" window and outlives the dev session in the registry. The
 * tray shows the item disabled instead of silently writing that.
 */
export function canOpenAtLogin(): boolean {
  return app.isPackaged
}
