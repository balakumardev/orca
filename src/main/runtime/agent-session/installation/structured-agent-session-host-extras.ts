import {
  bindHostChatFileCleanup,
  createChatFileCleanup,
  type ChatFileCleanup
} from '../../../native-chat/chat-files/chat-file-cleanup'
import { createAgentHomeSessionFileEntry } from '../../../native-chat/chat-files/agent-home-session-file-cleanup'
import { createOpenClaudeConversationEntry } from '../../../claude/transcripts/claude-open-chat-retention'
import { sharedToolProcessCaller } from '../environment/shared-tool-process-callers'
import { areKeptSharedToolCallersReady } from './kept-shared-tool-callers-ready'
import type { AgentSessionRecordStore } from '../records/agent-session-record-store'
import type { StructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { StructuredAgentSessionRuntimeDeps } from './structured-agent-session-runtime-contract'

export function createHostChatFileCleanup(
  deps: StructuredAgentSessionRuntimeDeps,
  store: AgentSessionRecordStore,
  installedHost: StructuredAgentSessionHost
): ChatFileCleanup {
  const cleanup = createChatFileCleanup({
    stateDirectory: deps.stateDirectory,
    listHeldSessionIds: () => (store.readOnly ? null : store.listHeldSessionIds()),
    listRecords: () => (store.readOnly ? null : store.listRecords()),
    getRecord: (sessionId) => store.getRecord(sessionId),
    hasLiveChild: (sessionId) => installedHost.reads.agentRunning(sessionId),
    serialize: (sessionId, task) => installedHost.serialize(sessionId, task),
    reconcileRestartLeases: () => installedHost.reconcileRestartLeases(),
    deleteSessionCheckpoints: (sessionId) => installedHost.deleteSessionCheckpoints(sessionId),
    extraEntries: [
      createAgentHomeSessionFileEntry({
        stateDirectory: deps.stateDirectory,
        listRecords: () => (store.readOnly ? null : store.listRecords()),
        isTokenLive: (token) => sharedToolProcessCaller(token) !== null,
        isCallerSetReady: areKeptSharedToolCallersReady
      }),
      createOpenClaudeConversationEntry(store)
    ],
    logger: deps.logger
  })
  bindHostChatFileCleanup(installedHost, cleanup)
  return cleanup
}

export function subscribeHostAttentionDelivery(
  host: StructuredAgentSessionHost,
  delivery: NonNullable<StructuredAgentSessionRuntimeDeps['attentionDelivery']> | undefined
): void {
  if (!delivery) {
    return
  }
  host.subscribeTurnCompletions({
    id: 'host-attention-delivery',
    userNotifications: true,
    includePrompts: true,
    emit: (event) => {
      if (event.type === 'end') {
        return
      }
      const sessionId =
        event.type === 'prompt' ? event.prompt.sessionId : event.completion.sessionId
      delivery.deliver(event, host.readStatusSummary(sessionId))
    },
    onState: delivery.reconcile,
    onClosed: delivery.forget
  })
}
