import {
  isWorkspaceBoardAvailable,
  type WorkspaceBoardRolloutSettings
} from '../../../../shared/settings/workspace-board-availability'

/**
 * A new profile has no board, so its (user-bound) chord falls through like any unbound key.
 * Settings is not the terminal surface the board opens over, so the command falls through there too.
 */
export function canOpenWorkspaceBoard(
  settings: WorkspaceBoardRolloutSettings | null | undefined,
  inSettings: boolean
): boolean {
  return !inSettings && isWorkspaceBoardAvailable(settings)
}
