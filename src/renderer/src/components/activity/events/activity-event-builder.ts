import type { AcceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import { hasOwnEntry } from './activity-event-record-entry'
import {
  getStructuredAgentSessionTabsByPaneKey,
  structuredTabsByPaneKey,
  type StructuredTab
} from '@/runtime/native-chat/tab-inventory/structured-agent-session-tabs'
import type {
  AgentStatusEntry,
  AgentStatusOrchestrationContext
} from '../../../../../shared/agent-status/contracts/agent-status-types'
import type { MigrationUnsupportedPtyEntry } from '../../../../../shared/agent-status/contracts/agent-status-ipc-payload'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { StructuredChatTabNames } from '@/runtime/native-chat/naming/structured-chat-tab-name'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type {
  TerminalLayoutSnapshot,
  TerminalTab
} from '../../../../../shared/workspace-layout/terminal-tab-types'
import type { PaneForegroundAgentEntry } from '@/store/slices/agent-status/pane-authority/pane-foreground-agent'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { ActivityLiveAgentSnapshot } from '../threads/activity-thread-types'
import { capActivityEventsWithHistory } from './activity-event-cap'
import {
  resolveActivityTabIndexes,
  type ActivityEventBuildCache
} from './activity-event-build-cache'
import { appendActivityAgentPresence } from './activity-agent-presence'
import { resolveActivityOwnerCache } from './activity-event-owner-cache'
import {
  applyIncrementalActivityPaneUpdates,
  collectIncrementalDirtyPaneKeys
} from './activity-event-incremental-pass'
import { createActivityEventCollector } from './activity-event-collector'
import {
  canReuseLivePaneSlot,
  deleteCachedLivePaneSlot,
  diffActivityBuildInputs,
  setCachedLivePaneSlot,
  type ActivityEventsBuildOutput,
  type CachedActivityEventsResult,
  type LiveBuildSnapshot
} from './activity-live-pane-slot-cache'
import { buildLiveActivityPaneSlot, type LivePaneBuildContext } from './activity-live-pane-builder'
import { appendUnsupportedEvents } from './activity-event-builder-sources'
import type { ActivityTabHostIndex } from '@/lib/workspace/activity/activity-tab-hosts'
import {
  resolveActivityEventOwner,
  type ActivityEventOwner,
  type ActivityTabContext
} from './activity-event-builder-context'
import type { Translate } from '@/i18n/use-translate'
import { hasLoadedChatReadMarkAliases } from '@/store/slices/agent-status/structured-sessions/chat-read-mark-aliases'

const EMPTY_PTY_IDS_BY_TAB_ID: Record<string, string[]> = {}

export type BuildActivityEventsArgs = {
  chatNames: StructuredChatTabNames
  agentStatusByPaneKey: AcceptedAgentStatuses
  runtimeAgentOrchestrationByPaneKey?: Record<string, AgentStatusOrchestrationContext>
  migrationUnsupportedByPtyId?: Record<string, MigrationUnsupportedPtyEntry>
  tabsByWorktree: Record<string, TerminalTab[]>
  ptyIdsByTabId?: Record<string, string[]>
  /** Presence needs live process evidence for the same pane, independent of its last turn. */
  paneForegroundAgentByPaneKey?: Readonly<Record<string, PaneForegroundAgentEntry>>
  terminalLayoutsByTabId?: Readonly<Record<string, TerminalLayoutSnapshot>>
  runtimePaneTitlesByTabId?: Readonly<Record<string, Record<number, string>>>
  nativeAgentPresenceByPaneKey?: Readonly<Record<string, AgentStatusEntry>>
  unifiedTabsByWorktree?: Record<string, Tab[]>
  /** Chats from the store's own tab map; reading them from a projected map rebuilds the shared list. */
  structuredTabs?: readonly StructuredTab[]
  worktreeMap: Map<string, Worktree>
  repoMap: Map<string, Repo>
  repos?: readonly Repo[]
  resolveWorktree?: (worktreeId: string, executionHostId?: ExecutionHostId) => Worktree | undefined
  confirmsWorktreeAbsence?: (worktreeId: string, hostId: ExecutionHostId) => boolean
  /** Every value the worktree resolvers read; without them a cached build cannot reuse any pane. */
  resolveWorktreeInputs?: readonly unknown[]
  acknowledgedAgentsByPaneKey: Record<string, number>
  /** Per-pane "Clear completed" cutoffs; events stamped at or before the cutoff are hidden. */
  activityClearedAtByPaneKey?: Record<string, number>
  now: number
}

function activityPresenceOwner(
  args: BuildActivityEventsArgs,
  tabHostIndex: ActivityTabHostIndex,
  ownerCache: Map<string, ActivityEventOwner>,
  t: Translate | undefined
): (context: ActivityTabContext, entry: AgentStatusEntry) => ActivityEventOwner {
  return (context, entry) =>
    resolveActivityEventOwner(args, context, entry, context.tab.ptyId, tabHostIndex, ownerCache, t)
}

/** Incremental builds patch only status panes; presence snapshots are rebuilt first, in a full build's order. */
function withIncrementalPresence(
  result: CachedActivityEventsResult,
  ctx: LivePaneBuildContext & { cache: ActivityEventBuildCache }
): CachedActivityEventsResult {
  const { args, cache, tabContext, tabHostIndex, ownerCache, t } = ctx
  const liveAgentByPaneKey: Record<string, ActivityLiveAgentSnapshot> = {}
  for (const paneKey of args.agentStatusByPaneKey.keys()) {
    const snapshot = cache.live.get(paneKey)?.build?.live
    if (snapshot) {
      liveAgentByPaneKey[paneKey] = snapshot
    }
  }
  appendActivityAgentPresence({
    args,
    cache,
    seenCacheKeys: null,
    tabContext,
    liveAgentByPaneKey,
    resolveOwner: activityPresenceOwner(args, tabHostIndex, ownerCache, t)
  })
  return { ...result, output: { ...result.output, liveAgentByPaneKey } }
}

export function activityPaneContext(
  args: BuildActivityEventsArgs,
  cache?: ActivityEventBuildCache,
  t?: Translate
) {
  const { indexes: tabIndexes, changedTabIds } = resolveActivityTabIndexes(args, cache)
  const { context: tabContext, hosts: tabHostIndex } = tabIndexes
  const owners = resolveActivityOwnerCache(args, tabIndexes, cache, t)
  const ownerCache = owners.entries
  const ownerGeneration = owners.generation
  const representedTabs = args.structuredTabs
    ? structuredTabsByPaneKey(args.structuredTabs)
    : getStructuredAgentSessionTabsByPaneKey(args.unifiedTabsByWorktree)
  const ptyIdsByTabId = args.ptyIdsByTabId ?? EMPTY_PTY_IDS_BY_TAB_ID
  const paneBuildCtx: LivePaneBuildContext = {
    args,
    cache,
    tabContext,
    tabHostIndex,
    ownerCache,
    ownerGeneration,
    representedTabs,
    ptyIdsByTabId,
    t
  }
  return { paneBuildCtx, changedTabIds }
}

export function buildActivityEvents(
  args: BuildActivityEventsArgs,
  cache?: ActivityEventBuildCache,
  t?: Translate
): ActivityEventsBuildOutput {
  const statuses = args.agentStatusByPaneKey
  const cursor = statuses.projection.changeCursor()
  const rowOwnersRevision = statuses.projection.rowOwnersRevision()
  const previousLive = cache?.lastLive
  const previousResult = cache?.lastResult
  if (cache) {
    // Cleared until this build finishes so an interrupted build cannot mislead the next one.
    cache.lastLive = undefined
    cache.lastResult = undefined
  }
  const { paneBuildCtx, changedTabIds } = activityPaneContext(args, cache, t)
  const { tabContext, tabHostIndex, ownerCache, ownerGeneration, representedTabs, ptyIdsByTabId } =
    paneBuildCtx
  const hasUnsupported = hasOwnEntry(args.migrationUnsupportedByPtyId)
  const hasReadMarkAliases = hasLoadedChatReadMarkAliases()

  const diff = diffActivityBuildInputs({
    args,
    previousLive,
    tabContext,
    representedTabs,
    ptyIdsByTabId,
    rowOwnersRevision,
    ownerGeneration,
    hasUnsupported,
    hasReadMarkAliases,
    changedTabIds
  })

  const commitCache = (result: CachedActivityEventsResult): ActivityEventsBuildOutput => {
    if (cache) {
      const nextLive: LiveBuildSnapshot = {
        projection: statuses.projection,
        cursor,
        rowOwnersRevision,
        ownerGeneration,
        representedTabs,
        orchestration: args.runtimeAgentOrchestrationByPaneKey,
        migrationUnsupportedByPtyId: args.migrationUnsupportedByPtyId,
        ptyIdsByTabId,
        acknowledged: args.acknowledgedAgentsByPaneKey,
        cleared: args.activityClearedAtByPaneKey,
        tabsByWorktree: args.tabsByWorktree,
        unifiedTabsByWorktree: args.unifiedTabsByWorktree,
        chatNames: args.chatNames,
        now: args.now
      }
      cache.lastLive = nextLive
      cache.lastResult = result
    }
    return result.output
  }

  const buildLivePane = (
    paneKey: string,
    entry: AgentStatusEntry,
    seenCacheKeys: Set<string> | null
  ) => buildLiveActivityPaneSlot(paneBuildCtx, paneKey, entry, seenCacheKeys)

  const incrementalDirty =
    cache && previousLive && previousResult
      ? collectIncrementalDirtyPaneKeys(cache, previousLive, previousResult, diff)
      : null
  if (cache && previousResult && incrementalDirty !== null) {
    return commitCache(
      withIncrementalPresence(
        applyIncrementalActivityPaneUpdates({
          cache,
          previousResult,
          args,
          dirtyPaneKeys: incrementalDirty,
          buildLivePane
        }),
        { ...paneBuildCtx, cache }
      )
    )
  }

  const collector = createActivityEventCollector()
  const liveAgentByPaneKey: Record<string, ActivityLiveAgentSnapshot> = {}
  // Live entries evict via deleteCachedLivePaneSlot and `!slot.build`; sweep `cache.panes` only when unsupported entries exist or changed.
  const seenCacheKeys =
    cache && (previousLive === undefined || hasUnsupported || !diff.sameMigrationUnsupported)
      ? new Set<string>()
      : null
  let hasAliasedPaneKey = false

  for (const [paneKey, entry] of statuses.entries()) {
    let slot = cache?.live.get(paneKey)
    if (!slot || !canReuseLivePaneSlot(diff, paneKey, entry, slot)) {
      slot = buildLivePane(paneKey, entry, seenCacheKeys)
      if (cache) {
        setCachedLivePaneSlot(cache, paneKey, slot)
        if (!slot.build) {
          cache.panes.delete(slot.cacheKey)
        }
        cache.deadlines.set(paneKey, slot.build ? slot.decaysAfter : undefined)
      }
    } else if (slot.build) {
      seenCacheKeys?.add(slot.cacheKey)
    }
    if (!slot.build) {
      continue
    }
    if (entry.paneKey !== paneKey || slot.build.rowEntry.paneKey !== paneKey) {
      hasAliasedPaneKey = true
    }
    if (slot.build.live) {
      liveAgentByPaneKey[paneKey] = slot.build.live
    }
    collector.push(slot.build.events, slot.build.rowEntry)
  }

  appendUnsupportedEvents({
    args,
    cache,
    seenCacheKeys,
    liveAgentByPaneKey,
    tabContext,
    resolveOwner: (context, entry, terminalPtyId) =>
      resolveActivityEventOwner(args, context, entry, terminalPtyId, tabHostIndex, ownerCache, t),
    pushPaneEvents: collector.push
  })

  // Clear/history caps retire events; confirmed agent presence keeps its own row.
  appendActivityAgentPresence({
    args,
    cache,
    seenCacheKeys,
    tabContext,
    liveAgentByPaneKey,
    resolveOwner: activityPresenceOwner(args, tabHostIndex, ownerCache, t)
  })

  if (cache && cache.live.size !== statuses.size) {
    for (const key of cache.live.keys()) {
      if (!statuses.has(key) && deleteCachedLivePaneSlot(cache, key)) {
        cache.panes.delete(`live:${key}`)
        cache.deadlines.delete(key)
      }
    }
  }
  if (cache && seenCacheKeys) {
    for (const cacheKey of cache.panes.keys()) {
      if (!seenCacheKeys.has(cacheKey)) {
        cache.panes.delete(cacheKey)
      }
    }
  }
  const capped = capActivityEventsWithHistory(collector.events)
  return commitCache({
    output: {
      events: capped.events,
      readOverflow: capped.readOverflow,
      liveAgentByPaneKey,
      paneEntryByPaneKey: collector.paneEntryByPaneKey
    },
    history: capped.history,
    working: capped.working,
    hasAliasedOrDuplicatePaneKey: hasAliasedPaneKey || collector.hasDuplicatePaneKey
  })
}
