import { runWithLaunchPath } from '../../shell-environment/hydrate-shell-path'
import type { UpdateFeed } from '../releases/update-feed'

/**
 * Invokes the native installer: the fork's custom Squirrel hook when registered, otherwise electron-updater's.
 */
export function invokeNativeUpdateInstall(
  silent: boolean,
  supervisorOwnsRelaunch: boolean,
  feed: UpdateFeed,
  nativeQuitAndInstall: ((silent: boolean) => void) | null
): void {
  runWithLaunchPath(() => {
    if (nativeQuitAndInstall) {
      nativeQuitAndInstall(silent)
    } else {
      feed.autoUpdater().quitAndInstall(silent, !supervisorOwnsRelaunch)
    }
  })
}
