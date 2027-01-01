import { app } from 'electron'

/** Restart commit metadata only when a packaged interactive macOS app changes version. */
export function computeDesktopRestartTarget(
  installMode: string,
  pendingVersion: string
): { sourceVersion: string; targetVersion: string; userDataDir?: string } | undefined {
  if (process.platform !== 'darwin' || !app.isPackaged || installMode !== 'interactive') {
    return undefined
  }
  const sourceVersion = app.getVersion().trim()
  const targetVersion = pendingVersion.trim()
  if (!sourceVersion || !targetVersion || sourceVersion === targetVersion) {
    return undefined
  }
  return {
    sourceVersion,
    targetVersion,
    ...(app.commandLine.getSwitchValue('user-data-dir')
      ? { userDataDir: app.getPath('userData') }
      : {})
  }
}
