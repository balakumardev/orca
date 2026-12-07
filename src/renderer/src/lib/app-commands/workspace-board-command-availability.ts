import { isWorkspaceBoardAvailable } from '../../../../shared/settings/workspace-board-availability'
import { useAppStore } from '../../store/index'

/** A new profile has no board, so its (user-bound) chord falls through like any unbound key. */
export function canOpenWorkspaceBoard(): boolean {
  return isWorkspaceBoardAvailable(useAppStore.getState().settings)
}
