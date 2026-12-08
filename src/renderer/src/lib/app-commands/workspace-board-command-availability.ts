import {
  isWorkspaceBoardAvailable,
  type WorkspaceBoardRolloutSettings
} from '../../../../shared/settings/workspace-board-availability'

/** A new profile has no board, so its (user-bound) chord falls through like any unbound key. */
export function canRunWorkspaceBoardCommand(
  activeView: string,
  settings: WorkspaceBoardRolloutSettings | null | undefined
): boolean {
  return activeView !== 'settings' && isWorkspaceBoardAvailable(settings)
}
