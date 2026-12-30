// Read-only eligibility helpers for retiring finished bot automation runs and stale tabs.
import { existsSync } from 'node:fs'
import type { AgentSessionRecord } from '#shared/agent-session/lifecycle/agent-session-record'
import type { OrcaSessionId } from '#shared/agent-session/identity/orca-session-address'
import type { Bot } from '#shared/bot-types'
import { isBotGroupMemberSession } from '#shared/bots/groups/bot-group'
import { botHomeOfSession } from '#shared/bots/chats/bot-home-of'
import { botOfHomeWorkspace } from '#shared/bots/workspaces/bot-homes'
import {
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId
} from '#shared/execution-host/execution-host'
import { journalSqlReads } from '../../native-chat/agent-session-journal/journal-sql-reads'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  canonicalOrcaSessionId,
  createChatOrcaSessionIdResolver
} from '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { conversationRecordReader } from '../../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import {
  botChatLastActivityAt,
  hostNow,
  isThreadLinkedChat,
  sideChatOwesNothingSync
} from './bot-finished-chat-close'

export const STALE_BOT_TAB_EVICTED_GRACE_MS = 10 * 60 * 1000
export const STALE_BOT_TAB_FAILED_GRACE_MS = 24 * 60 * 60 * 1000
export const ORPHAN_WORKER_TAB_GRACE_MS = 24 * 60 * 60 * 1000

const hasTeammateTab = (
  runtime: Pick<OrcaRuntimeService, 'parts'>,
  sessionId: string,
  teammateTabs?: ReadonlySet<string>
): boolean =>
  teammateTabs
    ? teammateTabs.has(sessionId)
    : runtime.parts.chats.chatTabPeople(sessionId).some((person) => person !== 'owner')

export const isSessionBusyOrObserved = (
  runtime: Pick<OrcaRuntimeService, 'parts'>,
  host: StructuredAgentSessionHost,
  sessionId: OrcaSessionId,
  teammateTabs?: ReadonlySet<string>
): boolean =>
  host.hasSession(sessionId) ||
  host.reads.subscriberCount(sessionId) > 0 ||
  hasTeammateTab(runtime, sessionId, teammateTabs)

export async function hasNoOpenBotItems(
  runtime: OrcaRuntimeService,
  botId: string,
  chatIds: readonly string[]
): Promise<boolean> {
  if (!runtime.parts.bots.botItems?.existingStore) {
    return true
  }
  try {
    const itemsStore = await runtime.parts.bots.botItems.existingStore()
    return !itemsStore || (await itemsStore.openInChats(botId, chatIds, 1)).total === 0
  } catch {
    return false
  }
}

export async function hasEmptyJournalQueue(
  host: StructuredAgentSessionHost,
  sessionId: OrcaSessionId
): Promise<boolean> {
  try {
    const reads = journalSqlReads(host.deps.journalDatabase.readers, sessionId)
    const [pending, queue] = await Promise.all([
      reads.pendingSubmissions(),
      reads.queue({ kind: 'list', facts: { reopenFloor: null } })
    ])
    return pending.length === 0 && queue.kind === 'list' && queue.cards.length === 0
  } catch {
    return false
  }
}

export function sessionIdentityIds(host: StructuredAgentSessionHost, sessionId: OrcaSessionId) {
  const rootId = canonicalOrcaSessionId(sessionId, conversationRecordReader(host.deps.store))
  const fromIds = [...new Set([rootId, sessionId])]
  const matchIds = new Set<string>(fromIds)
  return { rootId, fromIds, matchIds, chatIds: [...matchIds] }
}

export function isClosableBotHomeChat(
  runtime: OrcaRuntimeService,
  host: StructuredAgentSessionHost,
  bot: Bot,
  sessionId: OrcaSessionId,
  record: AgentSessionRecord,
  ids: ReturnType<typeof sessionIdentityIds>
): boolean {
  const resolver = createChatOrcaSessionIdResolver(conversationRecordReader(host.deps.store))
  return (
    botHomeOfSession(bot, ids.rootId, resolver) === null &&
    !isBotGroupMemberSession(sessionId) &&
    !isBotGroupMemberSession(ids.rootId) &&
    botOfHomeWorkspace([bot], record.location.workspaceId) !== null &&
    !isThreadLinkedChat(runtime, ids.chatIds) &&
    sideChatOwesNothingSync(runtime, bot.id, ids.fromIds, ids.matchIds)
  )
}

function isReleasedWorkerSession(runtime: OrcaRuntimeService, sessionId: string): boolean {
  const db = runtime.parts.orchestration.getExistingOrchestrationDb()
  if (!db) {
    return false
  }
  const prefix = `structured-agent-session-${sessionId}:`
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: query selects these two columns.
  const rows = db.db
    .prepare(
      'SELECT ownership_state, release_state FROM worker_terminal_resources WHERE substr(pane_key, 1, ?) = ?'
    )
    .all(prefix.length, prefix) as { ownership_state: string; release_state: string }[]
  return (
    rows.length > 0 &&
    rows.every((row) => row.ownership_state !== 'owned') &&
    rows.some((row) => row.ownership_state === 'released' && row.release_state === 'released')
  )
}

export function isStaleOrphanWorkerTab(
  runtime: OrcaRuntimeService,
  host: StructuredAgentSessionHost,
  sessionId: OrcaSessionId,
  record: AgentSessionRecord
): boolean {
  if (
    record.location.workspaceKind !== 'git-worktree' ||
    normalizeExecutionHostId(record.location.executionHostId) !== LOCAL_EXECUTION_HOST_ID ||
    record.location.wslDistro !== null ||
    !isReleasedWorkerSession(runtime, sessionId)
  ) {
    return false
  }
  const sep = record.location.workspaceId.indexOf('::')
  const worktreePath = sep !== -1 ? record.location.workspaceId.slice(sep + 2) : ''
  return (
    (worktreePath.length > 0 && !existsSync(worktreePath)) ||
    typeof record.sleptAt === 'number' ||
    hostNow(host) - botChatLastActivityAt(record) >= ORPHAN_WORKER_TAB_GRACE_MS
  )
}

export function isStaleBotTabAgeEligible(
  host: StructuredAgentSessionHost,
  record: AgentSessionRecord
): boolean {
  const age = hostNow(host) - botChatLastActivityAt(record)
  return (
    (record.lease.deathEvidence?.evictedIdle === true && age >= STALE_BOT_TAB_EVICTED_GRACE_MS) ||
    (record.lastTurn?.outcome === 'failure' && age >= STALE_BOT_TAB_FAILED_GRACE_MS)
  )
}

export const isNotClearedRecord = (record: AgentSessionRecord): boolean => {
  const command = record.conversationCommand
  return !(
    command?.command === 'clear' &&
    command.phase === 'committed' &&
    command.replacementSessionId
  )
}

export const isReleasedSettledRecord = (
  record: AgentSessionRecord | null
): record is AgentSessionRecord =>
  record !== null &&
  isNotClearedRecord(record) &&
  record.lease.claimStatus === 'released' &&
  record.lastTurn?.state === 'settled'
