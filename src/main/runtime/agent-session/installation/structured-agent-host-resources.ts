import { getAgentSessionOptionLaunchCatalog } from '#shared/agent-session/options/agent-session-option-catalog'
import { StructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { StructuredAgentSessionAdapterRouter } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-router'
import { StructuredAgentRegistry } from '../../../native-chat/agent-session-wire/providers/structured-agent-registry'
import { createStructuredAgentSessionProviderNaming } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-provider-naming'
import { AgentSessionRecoveryCapsule } from '../records/recovery/agent-session-recovery-capsule'
import {
  createStructuredAgentSessionOwnerProbe,
  createStructuredAgentSessionOwnerProbes
} from '../ownership/structured-agent-session-owner-probe'
import { createHostSidecarPromptSuggestions } from '../../../native-chat/prompt-suggestions/structured-prompt-suggestion-host-factory'
import { wslMovedChatCheckpointFolder } from '../../../persistence/moving-wsl-projects/desktop-state/wsl-moved-chat-record-lookup'
import { observePRWatchCommittedRows } from '../lifecycle/pr-watch-runtime'
import { structuredQuestionStatusObserver } from './structured-agent-session-question-status-observer'
import { readProviderDetachedJobs } from '../../../provider-process/provider-detached-jobs'
import { withProviderNaming } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-provider-naming'
import { createStructuredAgentProviderNamingGate } from './structured-agent-session-provider-naming-gate'
import { STRUCTURED_AGENT_RUNTIME_REGISTRATIONS } from './structured-agent-runtime-registrations'
import type { StructuredAgentAdapterContext } from './structured-agent-runtime-registration-types'
import type { StructuredAgentSessionRuntimeDeps } from './structured-agent-session-runtime-contract'
import type { OpenedAgentSessionRecordStore } from '../records/agent-session-record-store-slot'
import type { CatalogOwner } from '../model-catalog/structured-agent-model-catalog-wiring'
import { createDynamicCustomAcpAdapterPool } from './structured-agent-custom-acp-adapter-pool'

type HostHostDeps = {
  host: StructuredAgentSessionHost | null
  setHost: (host: StructuredAgentSessionHost) => void
  getChatFileCleanup: () => {
    chatAgentEnded(
      record: NonNullable<ReturnType<OpenedAgentSessionRecordStore['store']['getRecord']>>
    ): Promise<unknown>
  } | null
}

export function createStructuredHostResources(args: {
  deps: StructuredAgentSessionRuntimeDeps
  opened: Pick<OpenedAgentSessionRecordStore, 'store' | 'journalDatabase'>
  catalogOwner: CatalogOwner
  context: StructuredAgentAdapterContext
  hostRef: HostHostDeps
}) {
  const { deps, opened, catalogOwner, context, hostRef } = args
  const { store, journalDatabase } = opened
  const registrations = STRUCTURED_AGENT_RUNTIME_REGISTRATIONS.map(
    ({ definition, createAdapter }) => ({ definition, adapter: createAdapter(context) })
  )
  const agents = new StructuredAgentRegistry(registrations)
  const dynamicAgents = createDynamicCustomAcpAdapterPool(agents, context)
  dynamicAgents.sync(false)
  const adapter = new StructuredAgentSessionAdapterRouter(
    agents,
    async () => {
      await Promise.all([
        ...registrations.map((registration) => registration.adapter.closeAll()),
        ...dynamicAgents.adapters().map((item) => item.closeAll())
      ])
    },
    () => dynamicAgents.retiredAdapters()
  )
  const providerNaming = createStructuredAgentSessionProviderNaming({
    adapter,
    store,
    logger: deps.logger
  })
  const { isReadOnly, nameProvider } = createStructuredAgentProviderNamingGate(deps, providerNaming)
  const hostRefHolder: HostHostDeps = hostRef
  let host: StructuredAgentSessionHost
  host = new StructuredAgentSessionHost({
    store,
    adapter,
    sidecarPromptSuggestions: createHostSidecarPromptSuggestions(
      deps,
      store,
      adapter,
      () => hostRefHolder.host
    ),
    nameProviderConversation: (record) => nameProvider(record, true),
    agents,
    recoveryCapsule: new AgentSessionRecoveryCapsule(deps.stateDirectory),
    journalDatabase,
    claimKeyId: deps.claimKeyId,
    usageLimitAutoContinue: deps.usageLimitAutoContinue,
    ...(deps.assertQueuedMessageAllowed
      ? { assertQueuedMessageAllowed: deps.assertQueuedMessageAllowed }
      : {}),
    ...(deps.chatPaused ? { chatPaused: deps.chatPaused } : {}),
    ...(deps.restartContinued ? { restartContinued: deps.restartContinued } : {}),
    ...(deps.idleSweep ? { idleSweep: deps.idleSweep } : {}),
    ...(deps.idleCompaction ? { idleCompaction: deps.idleCompaction } : {}),
    probeOwner: createStructuredAgentSessionOwnerProbe(deps.hostId),
    probeOwners: createStructuredAgentSessionOwnerProbes(deps.hostId),
    launchArgsSetEffort: async (agent) => {
      const args = await deps.resolveLaunchArgs(agent)
      const effort = getAgentSessionOptionLaunchCatalog(agent)?.unknownModelOptions?.find(
        (option) => option.id === 'effort'
      )
      return effort?.apply.removeAgentArgs?.(args).length !== args.length
    },
    resolveLaunchEnv: (provider) => context.environment.resolveAgentEnvironment(provider),
    resolveWorkspacePath: deps.resolveWorkspacePath,
    checkpointFolder: wslMovedChatCheckpointFolder,
    ...(deps.createWorkspacePathResolver
      ? { createWorkspacePathResolver: deps.createWorkspacePathResolver }
      : {}),
    ...(deps.isWorkspaceGone ? { isWorkspaceGone: deps.isWorkspaceGone } : {}),
    openCodeProfileStatus: deps.openCodeProfileStatus,
    ...(deps.resolveSwitchAccountHome
      ? { resolveSwitchAccountHome: deps.resolveSwitchAccountHome }
      : {}),
    ...(deps.canSwitchAntigravityAccount
      ? { canSwitchAntigravityAccount: deps.canSwitchAntigravityAccount }
      : {}),
    logger: deps.logger,
    ...(deps.onRequestFailure ? { onRequestFailure: deps.onRequestFailure } : {}),
    onKeptAgentGone: deps.onKeptAgentGone,
    ...(deps.onIdleProviderDeath ? { onIdleProviderDeath: deps.onIdleProviderDeath } : {}),
    ...(deps.onUserClosedProvider ? { onUserClosedProvider: deps.onUserClosedProvider } : {}),
    ...(deps.onProviderSwitched ? { onProviderSwitched: deps.onProviderSwitched } : {}),
    ...(deps.onContextCleared ? { onContextCleared: deps.onContextCleared } : {}),
    resolveDefaultTargetSelection: deps.resolveDefaultTargetSelection,
    ...(deps.configuredPermissionMode
      ? { configuredPermissionMode: deps.configuredPermissionMode }
      : {}),
    onChildEnded: (sessionId) => {
      const record = store.getRecord(sessionId)
      const cleanup = hostRef.getChatFileCleanup()
      return record && cleanup
        ? cleanup.chatAgentEnded(record).then(() => undefined)
        : Promise.resolve()
    },
    observeCommittedRows: observePRWatchCommittedRows,
    onSessionStatusChanged: structuredQuestionStatusObserver(deps, store),
    onSessionAtRest: deps.onSessionAtRest,
    readDetachedJobs: readProviderDetachedJobs,
    bindWorkerRuntime: deps.bindWorkerRuntime,
    ...(deps.readWorkerDockPresence ? { readWorkerDockPresence: deps.readWorkerDockPresence } : {}),
    sessionMembershipCurrent: deps.sessionMembershipCurrent,
    ...(deps.statusSink ? { statusSink: deps.statusSink } : {}),
    ...(deps.conversationNaming
      ? { conversationNaming: withProviderNaming(deps.conversationNaming, nameProvider) }
      : {}),
    ...(deps.turnContext ? { turnContext: deps.turnContext } : {}),
    ...(deps.hasOpenDispatch ? { hasOpenDispatch: deps.hasOpenDispatch } : {}),
    ...(deps.autoVersionFallback ? { autoVersionFallback: deps.autoVersionFallback } : {}),
    ...(deps.quietTurnEnd ? { quietTurnEnd: deps.quietTurnEnd } : {}),
    ...(deps.isBotHome ? { isBotHome: deps.isBotHome } : {}),
    ...(deps.teammateListsChat ? { teammateListsChat: deps.teammateListsChat } : {}),
    ...(deps.queuedAgentMessageOwed ? { queuedAgentMessageOwed: deps.queuedAgentMessageOwed } : {}),
    ...(deps.startupLimits ? { startupLimits: deps.startupLimits } : {}),
    ...(deps.onSessionTabHidden ? { onSessionTabHidden: deps.onSessionTabHidden } : {}),
    ...(deps.onMessageAdmitted ? { onMessageAdmitted: deps.onMessageAdmitted } : {}),
    ...(deps.onPermissionPicked ? { onPermissionPicked: deps.onPermissionPicked } : {}),
    ...(deps.launchAccountHome ? { launchAccountHome: deps.launchAccountHome } : {}),
    ...(deps.launchTools ? { launchTools: deps.launchTools } : {}),
    isReadOnlySession: isReadOnly,
    ephemeralSession: isReadOnly,
    ...(deps.assertNoTerminalWriter ? { assertNoTerminalWriter: deps.assertNoTerminalWriter } : {}),
    ...(catalogOwner.modelCatalog ? { modelCatalog: catalogOwner.modelCatalog } : {})
  })
  hostRefHolder.setHost(host)
  return { host, adapter, registrations, dynamicAgents, providerNaming }
}
