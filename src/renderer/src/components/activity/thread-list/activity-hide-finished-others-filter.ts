import { createActivityStoredFlag } from '../activity-stored-flag'
import type { AgentPaneThread } from '../threads/activity-thread-types'
import { isStartedByAnotherParty } from './activity-only-mine-filter'

const hideFinishedOthersFlag = createActivityStoredFlag(
  'orca-custom.activity.hideFinishedOthers',
  true
)

/** Whether Activity hides finished (non-live) bot and worker rows while keeping confirmed-live ones visible; on by default. */
export function useActivityHideFinishedOthers(): boolean {
  return hideFinishedOthersFlag.useValue()
}

export function setActivityHideFinishedOthers(next: boolean): void {
  hideFinishedOthersFlag.set(next)
}

type ActiveCheckThread = Pick<
  AgentPaneThread,
  'currentAgentState' | 'paneEntry' | 'latestEvent' | 'migrationUnsupportedPtyId'
>

/** True when a thread is confirmed live (including idle presence), awaiting attention, or blocked on migration. */
export function isThreadActiveOrNeedsAttention(thread: ActiveCheckThread): boolean {
  const { currentAgentState, paneEntry, latestEvent, migrationUnsupportedPtyId } = thread
  return (
    currentAgentState !== null ||
    paneEntry?.state === 'working' ||
    paneEntry?.state === 'blocked' ||
    paneEntry?.state === 'waiting' ||
    latestEvent?.state === 'blocked' ||
    latestEvent?.state === 'waiting' ||
    migrationUnsupportedPtyId !== undefined
  )
}

/** True when another party started the row's agent and it is neither live nor waiting for attention. */
export function isFinishedThreadStartedByAnotherParty(
  thread: Pick<
    AgentPaneThread,
    | 'currentAgentEntry'
    | 'paneEntry'
    | 'latestEvent'
    | 'worktree'
    | 'currentAgentState'
    | 'migrationUnsupportedPtyId'
  >,
  isBotWorkspace: (worktree: AgentPaneThread['worktree']) => boolean
): boolean {
  return isStartedByAnotherParty(thread, isBotWorkspace) && !isThreadActiveOrNeedsAttention(thread)
}
