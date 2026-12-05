import {
  getStructuredAgentSessionTabsByPaneKey,
  structuredTabsByPaneKey
} from '@/components/native-chat/session/status/structured-agent-session-tabs'
import { isAgentStatusFresh } from '../../../../../shared/agent-status/contracts/agent-status-freshness'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import { parseAgentStatusPaneIdentity } from '../../../../../shared/agent-status/identity/agent-status-worktree-attribution'
import type { ActivityLiveAgentSnapshot } from '../threads/activity-thread-types'
import { resolvePaneBuild, type ActivityEventBuildCache } from './activity-event-build-cache'
import type { BuildActivityEventsArgs } from './activity-event-builder'
import type { ActivityEventOwner, ActivityTabContext } from './activity-event-builder-context'
import { resolvePanePresenceAgent } from './activity-pane-presence-evidence'
import { isHostMirroredDoneRow } from './activity-terminal-presence-inputs'

/** Presence contributes an Idle snapshot only; it never creates a turn or an unread completion. */
export function appendActivityAgentPresence(context: {
  args: BuildActivityEventsArgs
  cache: ActivityEventBuildCache | undefined
  seenCacheKeys: Set<string> | null
  tabContext: Map<string, ActivityTabContext>
  liveAgentByPaneKey: Record<string, ActivityLiveAgentSnapshot>
  resolveOwner: (tab: ActivityTabContext, entry: AgentStatusEntry) => ActivityEventOwner
}): void {
  const { args, cache, seenCacheKeys, tabContext, liveAgentByPaneKey, resolveOwner } = context
  const statuses = args.agentStatusByPaneKey
  const structuredTabs = args.structuredTabs
    ? structuredTabsByPaneKey(args.structuredTabs)
    : getStructuredAgentSessionTabsByPaneKey(args.unifiedTabsByWorktree)
  // A terminal agent needs process or host evidence and a chat needs a tab; only a host's settled rows are read from the status map.
  const paneKeys = new Set([
    ...Object.keys(args.paneForegroundAgentByPaneKey ?? {}),
    ...structuredTabs.keys()
  ])
  for (const [paneKey, row] of statuses) {
    if (isHostMirroredDoneRow(row)) {
      paneKeys.add(paneKey)
    }
  }
  const presenceKeys = new Set<string>()
  for (const paneKey of paneKeys) {
    // Fresh work/attention and missing-update snapshots keep their existing status authority.
    if (liveAgentByPaneKey[paneKey]) {
      continue
    }
    const structuredTab = structuredTabs.get(paneKey)
    const parsed = parseAgentStatusPaneIdentity(paneKey, structuredTab)
    const tabEntry = parsed ? tabContext.get(parsed.tabId) : undefined
    if (!tabEntry) {
      continue
    }
    // Fresh no-turn host evidence outranks a restored status for the same native session.
    const entry = args.nativeAgentPresenceByPaneKey?.[paneKey] ?? statuses.get(paneKey)
    const foreground = args.paneForegroundAgentByPaneKey?.[paneKey]
    const agentType = structuredTab
      ? entry?.structuredHostOwned && isAgentStatusFresh(entry, args.now)
        ? entry.agentType
        : null
      : resolvePanePresenceAgent({
          paneKey,
          tab: tabEntry.tab,
          entry,
          foreground,
          layout: args.terminalLayoutsByTabId?.[tabEntry.tab.id],
          titles: args.runtimePaneTitlesByTabId?.[tabEntry.tab.id],
          livePtyIds: args.ptyIdsByTabId?.[tabEntry.tab.id] ?? [],
          now: args.now
        })
    if (!agentType) {
      continue
    }
    const presenceEntry: AgentStatusEntry = entry
      ? { ...entry, agentType }
      : {
          paneKey,
          state: 'done',
          sessionBoundary: true,
          prompt: '',
          updatedAt: tabEntry.tab.createdAt,
          stateStartedAt: tabEntry.tab.createdAt,
          stateHistory: [],
          agentType,
          tabId: tabEntry.tab.id,
          worktreeId: tabEntry.worktreeId
        }
    const owner = resolveOwner(tabEntry, presenceEntry)
    const cacheKey = `presence:${paneKey}`
    presenceKeys.add(cacheKey)
    const { live } = resolvePaneBuild(
      {
        cacheKey,
        source: entry ?? foreground,
        entry: presenceEntry,
        orchestration: args.runtimeAgentOrchestrationByPaneKey?.[paneKey],
        worktree: owner.worktree,
        repo: owner.repo,
        tab: tabEntry.tab,
        agentType,
        agentAlive: true,
        acknowledgedAt: args.acknowledgedAgentsByPaneKey[paneKey] ?? 0,
        clearedAt: args.activityClearedAtByPaneKey?.[paneKey] ?? 0,
        liveState: 'idle'
      },
      cache,
      seenCacheKeys
    )
    if (live) {
      liveAgentByPaneKey[paneKey] = live
    }
  }
  if (cache) {
    for (const cacheKey of cache.presenceKeys) {
      if (!presenceKeys.has(cacheKey)) {
        cache.panes.delete(cacheKey)
      }
    }
    cache.presenceKeys = presenceKeys
  }
}
