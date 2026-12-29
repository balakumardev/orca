import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import type {
  ActivityEvent,
  ActivityLiveAgentSnapshot,
  AgentPaneThread
} from './activity-thread-types'

export type PaneThreadInputs = {
  events: readonly ActivityEvent[]
  live: ActivityLiveAgentSnapshot | undefined
  paneEntry: AgentStatusEntry | undefined
  paneLiveTitle: string | null | undefined
}

export type CachedPane = PaneThreadInputs & {
  thread: AgentPaneThread
  order: number
  position: number
}

/** Reuse unchanged thread objects and list identity so memoized rows/search caches survive unrelated store writes. */
export type AgentPaneThreadReuseCache = {
  previousByPaneKey: Map<string, CachedPane>
  previousList: AgentPaneThread[]
  generatedTitlesEnabled?: boolean
  /** Set by a reader of build changes; without one, builds skip the bookkeeping. */
  trackChanges?: boolean
  /** Panes whose thread was added, replaced or dropped by the last build; null when untracked. */
  changedPaneKeys: ReadonlySet<string> | null
}

export function createAgentPaneThreadReuseCache(): AgentPaneThreadReuseCache {
  return { previousByPaneKey: new Map(), previousList: [], changedPaneKeys: null }
}

export const NO_EVENTS: readonly ActivityEvent[] = []

export function arrayItemsEqual<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a.length !== b.length) {
    return false
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false
    }
  }
  return true
}

// Upstream preserves event/snapshot identity, making reference equality a valid change detector.
export function reuseThreadIfEqual(
  previous: AgentPaneThread | undefined,
  next: AgentPaneThread
): AgentPaneThread {
  if (
    previous !== undefined &&
    previous.paneKey === next.paneKey &&
    previous.paneTitle === next.paneTitle &&
    previous.worktree === next.worktree &&
    previous.repo === next.repo &&
    previous.tab === next.tab &&
    previous.agentType === next.agentType &&
    previous.currentAgentState === next.currentAgentState &&
    previous.currentAgentEntry === next.currentAgentEntry &&
    previous.paneEntry === next.paneEntry &&
    previous.responsePreview === next.responsePreview &&
    previous.latestTimestamp === next.latestTimestamp &&
    previous.latestEvent === next.latestEvent &&
    previous.migrationUnsupportedPtyId === next.migrationUnsupportedPtyId &&
    previous.unread === next.unread &&
    arrayItemsEqual(previous.events, next.events)
  ) {
    return previous
  }
  return next
}
