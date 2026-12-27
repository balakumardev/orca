import type { CreateWebRuntimeSessionTerminalOnHostArgs } from './terminal-create-contracts'
import {
  activateFrameDrawnCreatedTerminal,
  releaseTerminalCreateSelection,
  settleWebRuntimeTerminalPlacement
} from '../placement/web-runtime-terminal-placement-settlement'
import type { TerminalCreateSelection } from '../placement/web-runtime-terminal-create-selection'

/** True unless the search owner that started this terminal create has been retired. */
export function isWebRuntimeCreateOwnerCurrent(
  args: Pick<CreateWebRuntimeSessionTerminalOnHostArgs, 'isCurrent'>
): boolean {
  return args.isCurrent?.() !== false
}

/** A retired owner keeps the host's result for reconciliation instead of activating or placing it. */
export function retiredCreateOutcome(
  hostCreated: boolean,
  message: string
): { outcome: { status: 'created' } | { status: 'failed'; message: string } } {
  return { outcome: hostCreated ? { status: 'created' } : { status: 'failed', message } }
}

/**
 * Finishes a created terminal's activation and placement only while its search owner is current; a
 * retired owner releases the pending selection instead of stealing a frame or another owner's pane.
 */
export async function settleCreatedWebRuntimeTerminal(
  isCurrent: () => boolean,
  environmentId: string,
  args: CreateWebRuntimeSessionTerminalOnHostArgs,
  createdTabId: string | undefined,
  placementTabId: string | undefined,
  selection: TerminalCreateSelection | undefined,
  webTerminalPlacementParentTabId: (tabId: string) => string
): Promise<void> {
  if (!placementTabId && createdTabId && args.activate !== false) {
    if (!isCurrent()) {
      releaseTerminalCreateSelection(selection)
      return
    }
    await activateFrameDrawnCreatedTerminal(environmentId, args.worktreeId, createdTabId, selection)
  } else if (!placementTabId) {
    releaseTerminalCreateSelection(selection)
  }
  if (placementTabId && isCurrent()) {
    await settleWebRuntimeTerminalPlacement(
      environmentId,
      args.worktreeId,
      webTerminalPlacementParentTabId(placementTabId),
      {
        groupId: args.targetGroupId,
        afterTabId: args.afterTabId,
        activate: args.activate !== false,
        selection
      }
    )
  }
}
