import type { StructuredChatTabNames } from '@/runtime/native-chat/naming/structured-chat-tab-name'
import type { buildActivityEvents } from '../events/activity-event-builder'
import { createAgentPaneThreadReuseCache } from './activity-thread-builder'
import type { AgentPaneThread } from './activity-thread-types'
import type { AllAgentPaneThreadsStoreData } from './use-agent-pane-thread-store-data'

/** `live` keeps only panes with a live turn (the sidebar badge); `all` is every thread. */
export type ActivityThreadMode = 'all' | 'live'

export type ActivityThreadSnapshot = {
  storeData: AllAgentPaneThreadsStoreData
  allThreads: AgentPaneThread[]
}

/** What a build reads; its identity changes only when one of these does, so React compares it cheaply. */
export type ActivityThreadInputs = {
  storeData: AllAgentPaneThreadsStoreData
  /** Freshness expiry changes output without a store write. */
  agentStatusEpoch: number
  chatNames: StructuredChatTabNames
  /** Standalone owner names are translated. */
  scope: string
}

export type ActivityEventsBuild = ReturnType<typeof buildActivityEvents>

export type ThreadProjection = {
  cache: ReturnType<typeof createAgentPaneThreadReuseCache>
  build: ActivityEventsBuild | null
  generatedTitlesEnabled: boolean
  threads: AgentPaneThread[]
}

export const NO_THREADS: AgentPaneThread[] = []

export function createThreadProjection(): ThreadProjection {
  return {
    cache: createAgentPaneThreadReuseCache(),
    build: null,
    generatedTitlesEnabled: false,
    threads: NO_THREADS
  }
}
