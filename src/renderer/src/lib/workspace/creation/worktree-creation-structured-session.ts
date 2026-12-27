import { useAppStore } from '@/store/index'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import type { ActivateAndRevealResult } from '@/lib/workspace/activation/worktree-activation-outcome'
import { adoptAgentSessionLaunchVerdict } from '@/lib/agent-session/launch/routing/agent-session-launch-plan'
import type { AgentLaunchRoute } from '@/lib/agent-session/launch/routing/agent-launch-routing'
import type { WorktreeCreationRequest } from '@/lib/workspace/creation/pending-worktree-creation'
import { projectPendingStructuredWorktreeRequest } from '@/lib/workspace/creation/pending-worktree-structured-request'
import { retainWorktreeCreationChatInput } from '@/lib/workspace/creation/worktree-creation-chat-retained-input'
import { beginStructuredAgentSessionProvisionalLaunch } from '@/lib/agent-session/structured-agent-session-provisional-tab'
import '@/components/native-chat/composer/focus/use-native-chat-composer-reveal-focus'
import {
  applyCrossWindowWorktreeChatHandoffInput,
  resolveStructuredSessionHandoffSource,
  type WorktreeCreationCrossWindowHandoff
} from '@/lib/workspace/creation/worktree-creation-cross-window-input-sync'
import {
  openBackgroundDeclinedTerminal,
  openLayoutRefusedWorktreeTerminalFallback
} from '@/lib/workspace/creation/worktree-creation-background-mount'
import {
  captureNativeChatStagedInput,
  detachNativeChatStagedFiles,
  hasNativeChatStagedFiles
} from '@/store/native-chat/drafts/native-chat-draft-attachment-staging'
import { placeCreatedChatBeforeSetup } from '@/lib/workspace/creation/worktree-creation-chat-tab-placement'
import { capturePendingCreationQueuedChatMessages } from '@/lib/workspace/creation/worktree-creation-queued-chat-messages'
import { nativeChatComposerHasUserContent } from '@/store/native-chat/attachments/native-chat-pending-attachment-cache'
import {
  createWorktreeCreationDraftHandoff,
  isWorktreeCreationChatTargetCurrent,
  watchCreationChatHostUnlessHandoff
} from './worktree-creation-chat-session-guard'

export type WorktreeCreationStructuredSessionResult = {
  accepted: boolean
  cancelled: boolean
  retainedInput?: true
  activation: ActivateAndRevealResult | false
  primaryTabId: string | null
}

type LaunchStructuredWorktreeSessionArgs = {
  creationId: string
  request: WorktreeCreationRequest
  /** Required: a non-structured route opens no session here, so the caller must have gated on it. */
  agentLaunchRoute: AgentLaunchRoute
  worktreeId: string
  shouldActivateOnCompletion: boolean
  activation: ActivateAndRevealResult | false
  primaryTabId: string | null
  /** The Setup tab this create opened. */
  setupTabId?: string
  crossWindowHandoff?: WorktreeCreationCrossWindowHandoff
}

export async function launchStructuredWorktreeSession(
  args: LaunchStructuredWorktreeSessionArgs
): Promise<WorktreeCreationStructuredSessionResult> {
  let { activation, primaryTabId } = args
  const settled = { accepted: true, cancelled: false }
  const handoff = args.crossWindowHandoff
  const isTargetCurrent = (): boolean => isWorktreeCreationChatTargetCurrent(args.request)
  // The composer's route already asked the host whether it runs this agent as a chat.
  if (!args.request.agent || args.agentLaunchRoute !== 'structured-native-chat') {
    return { ...settled, activation, primaryTabId }
  }
  const isCancelled = (): boolean =>
    !handoff && !useAppStore.getState().pendingWorktreeCreations[args.creationId]
  if (isCancelled()) {
    return { ...settled, cancelled: true, activation, primaryTabId }
  }
  if (!handoff) {
    // Freeze the first send; unsent typing stays with the composer until its replacement is ready.
    useAppStore.getState().updatePendingWorktreeCreation(args.creationId, {
      worktreeId: args.worktreeId,
      chatInputHandedOff: true,
      chatHandedOffAt: Date.now()
    })
  }
  const pending = handoff
    ? undefined
    : useAppStore.getState().pendingWorktreeCreations[args.creationId]
  const request = handoff
    ? args.request
    : projectPendingStructuredWorktreeRequest(pending, args.request)
  const { agent } = request
  if (!agent) {
    return { ...settled, activation, primaryTabId }
  }
  const promptSkills = handoff?.heldChatSkills ?? pending?.heldChatSkills
  const { sourceScope, queuedSource } = resolveStructuredSessionHandoffSource(
    args.creationId,
    agent,
    handoff,
    pending
  )
  const queued = capturePendingCreationQueuedChatMessages(sourceScope, queuedSource)
  const promptAttachments = queued.heldAttachments
  const prepareInput = captureNativeChatStagedInput(sourceScope, {
    text: request.launchDraftPrompt ?? request.quickPrompt,
    attachments: promptAttachments
  })
  const needsChat = (): boolean =>
    Boolean(
      handoff?.hasPendingChatInput ||
      promptAttachments?.length ||
      promptSkills?.length ||
      queued.count > 0 ||
      (!handoff && nativeChatComposerHasUserContent(sourceScope)) ||
      hasNativeChatStagedFiles(sourceScope)
    )
  const retainInput = (): WorktreeCreationStructuredSessionResult =>
    retainWorktreeCreationChatInput({
      creationId: args.creationId,
      worktreeId: args.worktreeId,
      request,
      handoff,
      activation,
      primaryTabId
    })
  // Chat-only Retry skips worktree creation, so it must validate the same saved authority itself.
  if (!isTargetCurrent()) {
    return retainInput()
  }
  // Reuse composer-fixed route/delivery through retries; later host changes must not re-resolve this create.
  const plan = adoptAgentSessionLaunchVerdict({
    route: args.agentLaunchRoute,
    requestedSurface: request.requestedSurface ?? (needsChat() ? 'chat' : undefined),
    requestId: args.creationId,
    agent,
    ...(request.launchInputs?.sessionOptions
      ? { launchOptions: request.launchInputs.sessionOptions }
      : {}),
    ...(request.launchInputs?.chatSessionOptions !== undefined
      ? { chatLaunchOptions: request.launchInputs.chatSessionOptions }
      : {}),
    prompt: request.launchDraftPrompt ?? request.quickPrompt,
    promptAttachments,
    promptSkills,
    ...(hasNativeChatStagedFiles(sourceScope)
      ? {
          preparePrompt: async (sessionId, target) =>
            prepareInput.prepare(
              {
                text: request.launchDraftPrompt ?? request.quickPrompt,
                attachments: promptAttachments,
                skills: promptSkills
              },
              {
                sessionId,
                runtimeEnvironmentId: target.kind === 'environment' ? target.environmentId : null
              }
            )
        }
      : {}),
    ...(request.promptDelivery ? { promptDelivery: request.promptDelivery } : {})
  })
  let layoutRefused = false
  const abandoned = new AbortController()
  const revealAbandoned = new AbortController()
  const tabOpen = Promise.withResolvers<string | null>()
  const stopWaiting = (): void => tabOpen.resolve(null)
  abandoned.signal.addEventListener('abort', stopWaiting, { once: true })
  const unsubscribe = watchCreationChatHostUnlessHandoff(
    handoff,
    args.creationId,
    request,
    abandoned,
    revealAbandoned
  )
  const handOffDraft = createWorktreeCreationDraftHandoff(args, handoff, {
    sourceScope,
    abandoned,
    revealAbandoned,
    isTargetCurrent
  })
  // The surfaces that took the input: a published chat, or (plain text only) a terminal.
  let chatOpened = false
  let reached = false
  const inputLost = (): boolean =>
    (!chatOpened && needsChat()) || (!reached && Boolean(plan.prompt?.trim()))
  try {
    const launch = beginStructuredAgentSessionProvisionalLaunch({
      plan,
      hooks: {
        signal: abandoned.signal,
        beforeCreate: isTargetCurrent,
        targetGuard: request.targetGuard
      },
      declinedTerminal: { agentArgs: request.launchInputs?.agentArgs },
      target: { worktreeId: args.worktreeId, executionHostId: request.executionHostId },
      activate: handoff ? true : args.shouldActivateOnCompletion,
      ...(args.shouldActivateOnCompletion
        ? {}
        : {
            onHostDeclined: (host) =>
              openBackgroundDeclinedTerminal(
                { ...args, request },
                host,
                pending?.heldChatMessage,
                abandoned.signal
              )
          }),
      beforeOpen: () => !abandoned.signal.aborted && !isCancelled() && isTargetCurrent(),
      onTabOpenSettled: (tabId, reason) => {
        layoutRefused = reason === 'layout-refused'
        if (tabId && args.setupTabId) {
          placeCreatedChatBeforeSetup(args.worktreeId, tabId, args.setupTabId)
        }
        void handOffDraft(tabId).then(
          () => tabOpen.resolve(tabId),
          (error: unknown) => {
            console.error('worktree create: draft handoff failed', args.worktreeId, error)
            tabOpen.resolve(tabId)
          }
        )
      }
    })
    if (!launch && handoff) {
      return { accepted: false, cancelled: false, activation, primaryTabId }
    }
    if (launch) {
      // Keep the pending chat until the layout owner's answering frame provides its replacement.
      primaryTabId = await tabOpen.promise
      if (!isTargetCurrent() && !isCancelled()) {
        launch.cancel()
        return retainInput()
      }
      if (primaryTabId !== null) {
        void launch.promptDeliveryResult?.then(() => prepareInput.release())
      }
      if (abandoned.signal.aborted || isCancelled()) {
        launch.cancel()
        queued.release()
        return { ...settled, cancelled: true, activation, primaryTabId }
      }
      chatOpened = primaryTabId !== null
      void queued.deliverToTab(primaryTabId, launch.promptDeliveryResult)
      applyCrossWindowWorktreeChatHandoffInput(
        primaryTabId,
        agent,
        handoff,
        launch.promptDeliveryResult
      )
      reached =
        chatOpened ||
        (!layoutRefused && launch.tab === null && (await launch.settlement).kind === 'terminal')
    }
    const stillVisible = (): boolean => {
      const state = useAppStore.getState()
      return (
        !activation &&
        isTargetCurrent() &&
        state.activeView === 'terminal' &&
        state.activePendingCreationId === args.creationId
      )
    }
    if (
      launch &&
      args.shouldActivateOnCompletion &&
      !reached &&
      plan.prompt &&
      layoutRefused &&
      !needsChat()
    ) {
      if (abandoned.signal.aborted || isCancelled()) {
        launch.cancel()
        return { ...settled, cancelled: true, activation, primaryTabId }
      }
      const fallback = await openLayoutRefusedWorktreeTerminalFallback({
        creationId: args.creationId,
        worktreeId: args.worktreeId,
        agent,
        request,
        // A layout refusal changes the surface, not the captured creation target.
        workspaceExecutionHostId: request.executionHostId,
        targetGuard: request.targetGuard,
        prompt: plan.prompt,
        promptDelivery: plan.promptDelivery,
        activate: stillVisible()
      })
      if (fallback.reached) {
        reached = true
        primaryTabId = fallback.primaryTabId
      }
    }
    if (inputLost() && !isCancelled()) {
      return retainInput()
    }
    if (launch && args.shouldActivateOnCompletion && stillVisible()) {
      activation = activateAndRevealWorktree(args.worktreeId, {
        // A local twin can still be selected beneath the pending creation panel.
        executionHostId: request.executionHostId,
        targetGuard: request.targetGuard,
        providesInitialSurface: chatOpened || (reached && layoutRefused),
        worktreeCreationId: args.creationId
      })
      primaryTabId ??= activation === false ? null : activation.primaryTabId
    }
  } catch (error) {
    // Contain this fire-and-forget caller’s errors or the panel remains mid-create.
    console.error('worktree create: structured chat tab failed to open', args.worktreeId, error)
    if (inputLost() && !isCancelled()) {
      return retainInput()
    }
    return { ...settled, activation, primaryTabId }
  } finally {
    if (handoff && !chatOpened) {
      detachNativeChatStagedFiles(sourceScope)
      prepareInput.release()
      queued.release()
    }
    abandoned.signal.removeEventListener('abort', stopWaiting)
    unsubscribe()
  }
  return { ...settled, activation, primaryTabId }
}
