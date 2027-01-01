import { watchEmptyChatRows } from './structured-agent-session-empty-chat-rows'
import { createStructuredHostResources } from './structured-agent-host-resources'
import { pruneSharedCodexProofs } from '../../../codex/app-server/shared-servers/codex-shared-server-pool'
import { createOpenClaudeConversationEntry } from '../../../claude/transcripts/claude-open-chat-retention'
// Loaded on first host install: the host, router and every provider adapter stay out of startup.

import { writeStructuredAgentSessionOrcaNote } from '../../../native-chat/agent-session-wire/structured-agent-session-orca-note'
import { subscribeTurnContextFeeds } from './structured-agent-session-turn-context-feeds'
import { subscribeAccountRecoveryFeed } from './account-recovery-turn-feed'
import { bindAtRestCommandContexts } from '../../../native-chat/agent-session-wire/options/at-rest-command-context'
import type { StructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { setStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { areKeptSharedToolCallersReady } from './kept-shared-tool-callers-ready'
import { createAgentHomeSessionFileEntry } from '../../../native-chat/chat-files/agent-home-session-file-cleanup'
import {
  bindHostChatFileCleanup,
  createChatFileCleanup,
  type ChatFileCleanup
} from '../../../native-chat/chat-files/chat-file-cleanup'
import { sharedToolProcessCaller } from '../environment/shared-tool-process-callers'
import {
  createPendingWritesDrainer,
  type InstalledRuntime
} from './structured-agent-session-runtime-teardown'
import type { OpenedAgentSessionRecordStore } from '../records/agent-session-record-store-slot'
import { installAgentSessionAttachments } from './structured-agent-session-attachment-wiring'
import { installProviderRelayDurability } from '../../../provider-relay/app-provider-relays'
import { installProviderRelayRecords } from '../../../provider-relay/provider-relay-placed-records'
import { onCustomAcpAgentsChanged } from '../../../acp/launch/custom-acp-launch-registry'
import { createStructuredAgentSessionLifecycleDelivery } from '../lifecycle/structured-agent-session-lifecycle-delivery'
import { createStructuredAgentSessionDispatchFollowUps } from '../lifecycle/structured-agent-session-dispatch-followups'
import type { CatalogOwner } from '../model-catalog/structured-agent-model-catalog-wiring'
import type { StructuredAgentAdapterContext } from './structured-agent-runtime-registration-types'
import type { StructuredAgentSessionRuntimeDeps } from './structured-agent-session-runtime-contract'

export async function installOnJournal(
  deps: StructuredAgentSessionRuntimeDeps,
  { journalDatabase, store }: OpenedAgentSessionRecordStore,
  catalogOwner: CatalogOwner
): Promise<InstalledRuntime> {
  let host: StructuredAgentSessionHost | null = null
  let chatFileCleanup: ChatFileCleanup | null = null
  const lifecycle = createStructuredAgentSessionLifecycleDelivery({
    handle: (event) => host?.handleAdapterEvent(event),
    noteOutcomeLost: (event) => host?.eventRecovery.noteLost(event),
    logger: deps.logger,
    // An agent that publishes an observed exit only after its own close work drains it here.
    drainObservedExits: async () => {
      await Promise.all([
        ...registrations.map(({ adapter }) => adapter.drainObservedExits?.() ?? Promise.resolve()),
        ...dynamicAgents.adapters().map((item) => item.drainObservedExits?.() ?? Promise.resolve())
      ])
    }
  })
  const context: StructuredAgentAdapterContext = {
    deps,
    store,
    journalDatabase,
    environment: catalogOwner.environment,
    deliverLifecycle: lifecycle.deliver,
    followUps: createStructuredAgentSessionDispatchFollowUps({
      host: () => host,
      logger: deps.logger
    }),
    host: () => host
  }
  const resources = createStructuredHostResources({
    deps,
    opened: { store, journalDatabase },
    catalogOwner,
    context,
    hostRef: {
      host,
      setHost: (next) => {
        host = next
      },
      getChatFileCleanup: () => chatFileCleanup
    }
  })
  const { adapter, registrations, dynamicAgents, providerNaming } = resources
  const installedHost: StructuredAgentSessionHost = resources.host
  host = installedHost
  // Relayed output is acked once the writes covering it landed; streamed text is flushed only on
  // ask. A forced ack (the daemon's ask, a hand-off) saves all streamed text, deferrable included.
  installProviderRelayDurability((sessionId, force) =>
    force
      ? installedHost.flushStreamedEvents(sessionId)
      : installedHost.flushStreamedEvents(sessionId, true)
  )
  // A kept shared agent reads which chats' runs it still carries.
  installProviderRelayRecords({
    get: store.getRecord,
    list: store.listRecords,
    endPooledRunPart: (sessionId, workload) =>
      store.updateRecord(sessionId, { kind: 'pooled-run-part-ended', workload })
  })
  const stopTabs = watchEmptyChatRows(host, deps)
  const stopCodexProofPruning = store.onRecordsChanged(pruneSharedCodexProofs)
  if (deps.attentionDelivery) {
    const installed = host
    const delivery = deps.attentionDelivery
    installed.subscribeTurnCompletions({
      id: 'host-attention-delivery',
      userNotifications: true,
      includePrompts: true,
      emit: (event) => {
        if (event.type === 'end') {
          return
        }
        const sessionId =
          event.type === 'prompt' ? event.prompt.sessionId : event.completion.sessionId
        delivery.deliver(event, installed.readStatusSummary(sessionId))
      },
      onState: delivery.reconcile,
      onClosed: delivery.forget
    })
  }
  const turnContextHost = host
  subscribeTurnContextFeeds(
    turnContextHost,
    deps.turnContext,
    (sessionId, clientMessageId, body) =>
      writeStructuredAgentSessionOrcaNote(turnContextHost, sessionId, clientMessageId, body),
    (sessionId, keys) =>
      void store.updateRecord(sessionId, { kind: 'bot-context-keys', keys }).catch(() => {})
  )
  let turnAttention:
    | ReturnType<NonNullable<StructuredAgentSessionRuntimeDeps['createTurnAttention']>>
    | undefined
  let stopAccountRecovery: (() => void) | undefined
  let stopTurnAttention: (() => void) | undefined
  let stopChatFileSweep: (() => void) | undefined
  let stopCommands: (() => void) | undefined
  let stopCustomAcpSync: (() => void) | undefined
  let detachCatalog: (() => void) | undefined
  const stopOwnedWork = (): Promise<void> => {
    stopAccountRecovery?.()
    stopTabs?.()
    stopCodexProofPruning()
    turnAttention?.stop()
    stopTurnAttention?.()
    const namingStopped = providerNaming.stop()
    detachCatalog?.()
    stopCustomAcpSync?.()
    stopCommands?.()
    dynamicAgents.unbindAllCommands()
    stopChatFileSweep?.()
    deps.turnContext?.dispose?.()
    deps.attentionDelivery?.clear()
    host?.deps.sidecarPromptSuggestions?.dispose()
    return namingStopped
  }
  try {
    stopAccountRecovery = subscribeAccountRecoveryFeed(
      host,
      store,
      deps.usageLimitAutoContinue?.noteTurnSucceeded,
      deps.usageLimitAutoContinue?.subscribeFallbackCooldownUsageRecovery
    )
    turnAttention = deps.createTurnAttention?.()
    if (turnAttention) {
      const installed = host
      const onTurnAttention = turnAttention.onTurnAttention
      stopTurnAttention = installed.subscribeTurnCompletions({
        id: 'host-turn-attention',
        routeWorkerPrompt: (event) => onTurnAttention(event, installed.readStatusSummary),
        includePrompts: true,
        includeRaisedTogether: true,
        emit: (event) => onTurnAttention(event, installed.readStatusSummary)
      })
    }
    installAgentSessionAttachments({
      stateDirectory: deps.stateDirectory,
      store,
      journalDatabase,
      retainedUploadIds: deps.owedItemAttachmentUploads
        ? (root) => deps.owedItemAttachmentUploads!(deps.stateDirectory, root)
        : undefined,
      logger: deps.logger
    })
    chatFileCleanup = createChatFileCleanup({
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
    bindHostChatFileCleanup(installedHost, chatFileCleanup)
    stopChatFileSweep = chatFileCleanup.start()
    stopCommands = bindAtRestCommandContexts([
      ...registrations.map(({ adapter }) => adapter.atRestCommands),
      ...dynamicAgents.activeAdapters().map((item) => item.atRestCommands)
    ])
    stopCustomAcpSync = onCustomAcpAgentsChanged(() => dynamicAgents.sync(true))
    detachCatalog = catalogOwner.attach({ store, host })
    void host.deps.modelCatalog?.prewarm()
    setStructuredAgentSessionHost(host)
    turnAttention?.start()
  } catch (error) {
    await stopOwnedWork()
    throw error
  }
  return {
    host: installedHost,
    adapter,
    // Include starts before child publication and ownership retained after a failed close.
    hasSourceUpdateWork: () =>
      installedHost.chatSessionCount() > 0 || adapter.hasPendingSessionOwnership(),
    journalDatabase,
    waitForRecovery: lifecycle.drain,
    drainPendingWrites: createPendingWritesDrainer(
      () => [...registrations.map(({ adapter }) => adapter), ...dynamicAgents.adapters()],
      store,
      deps.logger
    ),
    stopBackgroundWork: stopOwnedWork
  }
}
