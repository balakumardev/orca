import { useAppStore } from '../../store/index'
import { isWorkspaceBoardAvailable } from '../../../../shared/settings/workspace-board-availability'

/** A new profile has no board, so its (user-bound) chord falls through like any unbound key. */
export function isWorkspaceBoardShortcutActive(activeView: string): boolean {
  return activeView !== 'settings' && isWorkspaceBoardAvailable(useAppStore.getState().settings)
}
