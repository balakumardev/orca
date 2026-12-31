import { useMemo, useSyncExternalStore } from 'react'
import { useAppStore } from '@/store'
import { selectBotsEnabled } from '@/lib/bots-enabled'
import { readBots, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { readBotGroups, subscribeToBotGroupChanges } from '@/lib/bot-group-catalog-snapshot'
import { recomputeOn } from '@/lib/recompute-on'
import { useAppStoreWithHostStatuses } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import {
  isAutomationGeneratedWorkspace,
  isCliCreatedWorkspace
} from '../../../../../shared/worktree/visibility/workspace-kinds'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotGroup } from '../../../../../shared/bots/groups/bot-group'
import type { BotHomeOwner } from '../../../../../shared/bots/workspaces/bot-homes'
import { createActivityStoredFlag } from '../activity-stored-flag'
import { botOfWorkspace } from '../inbox/activity-inbox-bot-workspace'
import type { AgentPaneThread } from '../threads/activity-thread-types'
import { isBotGroupWorkspace, selectBotHomeWorkspaceIdsKey } from './activity-only-mine-bot-homes'
import {
  isFinishedThreadStartedByAnotherParty,
  useActivityHideFinishedOthers
} from './activity-hide-finished-others-filter'

/** A dispatched worker reports to its coordinator, not to you; its coordinator's row speaks for it. */
function isChildWorkerEntry(entry: { orchestration?: unknown } | null | undefined): boolean {
  return entry?.orchestration !== undefined
}

const onlyMineFlag = createActivityStoredFlag('orca-custom.activity.onlyAgentsIStarted')
const NO_BOTS: readonly Bot[] = []
const NO_GROUPS: readonly BotGroup[] = []
const subscribeToNothing = (): (() => void) => () => {}
const readNoBots = (): readonly Bot[] => NO_BOTS
const readNoGroups = (): readonly BotGroup[] => NO_GROUPS

/** Whether the Activity list keeps only agents the user started; off until opted in. */
export function useActivityOnlyMine(): boolean {
  return onlyMineFlag.useValue()
}

export function setActivityOnlyMine(next: boolean): void {
  onlyMineFlag.set(next)
}

/** 1 while the filter is on, so the options button counts it with the other active filters. */
export function useActivityOnlyMineFilterCount(): number {
  return useActivityOnlyMine() ? 1 : 0
}

type StartedByThread = Pick<
  AgentPaneThread,
  'currentAgentEntry' | 'paneEntry' | 'latestEvent' | 'worktree'
>

/** True when Orca recorded that something other than the user started the row's current agent. */
export function isStartedByAnotherParty(
  thread: StartedByThread,
  isBotWorkspace: (worktree: AgentPaneThread['worktree']) => boolean
): boolean {
  const { worktree } = thread
  return (
    // A dispatched worker, live or finished, read as the Activity inbox reads it.
    isChildWorkerEntry(thread.currentAgentEntry) ||
    isChildWorkerEntry(thread.paneEntry) ||
    isChildWorkerEntry(thread.latestEvent?.entry) ||
    // A bot's or a bot group's home folder, or a workspace under one: their chats and scheduled runs.
    isBotWorkspace(worktree) ||
    // A workspace a bot created or was handed; a released stamp means that bot was deleted.
    (worktree.botOwner !== undefined && worktree.botOwner.released !== true) ||
    isAutomationGeneratedWorkspace(worktree) ||
    isCliCreatedWorkspace(worktree)
  )
}

/** The rows another party did not start (or, when only hiding finished, rows still active or user-started). */
function keepThreadsStartedByMe(
  threads: AgentPaneThread[],
  bots: readonly Bot[],
  groups: readonly BotGroup[],
  onlyMine: boolean
): AgentPaneThread[] {
  // Read here, outside the hook, so React Compiler still compiles the hook that calls this.
  const state = useAppStore.getState()
  const isBotWorkspace = (worktree: AgentPaneThread['worktree']): boolean =>
    botOfWorkspace(state, bots, worktree) !== null || isBotGroupWorkspace(state, groups, worktree)
  return threads.filter((thread) =>
    onlyMine
      ? !isStartedByAnotherParty(thread, isBotWorkspace)
      : !isFinishedThreadStartedByAnotherParty(thread, isBotWorkspace)
  )
}

/** The threads left while either filter is on; the same array while both are off, so later memos reuse it. */
export function useThreadsStartedByMe(threads: AgentPaneThread[]): AgentPaneThread[] {
  const onlyMine = useActivityOnlyMine()
  const hideFinishedOthers = useActivityHideFinishedOthers()
  const active = onlyMine || hideFinishedOthers
  // The bot and group catalogs are read only while filtering, so they never re-render the list otherwise.
  const allBots = useSyncExternalStore(
    active ? subscribeToBotChanges : subscribeToNothing,
    active ? readBots : readNoBots
  )
  const allGroups = useSyncExternalStore(
    active ? subscribeToBotGroupChanges : subscribeToNothing,
    active ? readBotGroups : readNoGroups
  )
  const botsEnabled = useAppStore(selectBotsEnabled)
  const bots = active && botsEnabled ? allBots : NO_BOTS
  const groups = active && botsEnabled ? allGroups : NO_GROUPS
  const owners = useMemo(
    (): readonly BotHomeOwner[] => (groups.length === 0 ? bots : [...bots, ...groups]),
    [bots, groups]
  )
  // Changes only when the set of bot- or group-owned workspaces does, so unrelated worktree writes keep the memo.
  const homeWorkspaceKey = useAppStoreWithHostStatuses((s, statuses) =>
    selectBotHomeWorkspaceIdsKey(s, statuses, owners)
  )
  return useMemo(() => {
    if (!active) {
      return threads
    }
    // The key is an input it never reads: a workspace can move under a home while bots, groups and rows stay.
    return recomputeOn([homeWorkspaceKey], () =>
      keepThreadsStartedByMe(threads, bots, groups, onlyMine)
    )
  }, [threads, active, onlyMine, bots, groups, homeWorkspaceKey])
}
