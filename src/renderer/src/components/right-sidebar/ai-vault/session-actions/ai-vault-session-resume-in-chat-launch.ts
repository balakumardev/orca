import { toast } from 'sonner'
import { agentActionSender } from '@/lib/workspace/ownership/owner-agent-action'
import { parseRoutableExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { agentLabel } from '../../../../../../shared/ai-vault/session-display/ai-vault-session-filters'
import { CLI_CONVERSATION_ADOPTING_AGENTS } from '../../../../../../shared/agent-session/view/structured-agent-cli-conversation-adoption'
import type { CliConversationRowAgent } from '../../../../../../shared/agent-session/view/structured-agent-cli-conversation-adoption'
import { hasRuntimeRpcErrorCode } from '../../../../../../shared/remote-runtime/rpc/runtime-rpc-error-code'
import { isLegacySharedCodexHome } from '../../../../../../shared/ai-vault/resume/ai-vault-resume-preparation'
import { prepareAiVaultSessionForResume } from '@/lib/agent-session/resume/history/ai-vault-session-resume-preparation'
import { guardedAiVaultResumeRequest } from '@/lib/agent-session/resume/history/ai-vault-session-resume-host-request'
import { adoptAgentSessionLaunchVerdict } from '@/lib/agent-session/launch/routing/agent-session-launch-plan'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import * as provisional from '@/lib/agent-session/structured-agent-session-provisional-tab'
import { admitStructuredLaunchOnHost } from '@/lib/agent-session/launch/structured-agent-session-host-admission'
import { toRuntimeWorktreeSelector } from '@/runtime/rpc/targets/runtime-worktree-selector'
import { cliConversationExitGuidance } from '@/lib/agent-session/resume/history/cli-conversation-exit-guidance'
import { activateAiVaultStructuredSession } from '@/lib/agent-session/open/activate-ai-vault-structured-session'
import * as workerGuard from '@/components/tab-bar/session-actions/cli-chat-resume-worker-guard'
import * as launchFailure from '@/lib/agent-session/launch/structured-agent-session-launch-failure'
import { agentSessionWriteFailureText } from '@/components/native-chat/messages/notices/agent-session-write-notice-text'
import { workspaceHasSleepingAgentSessions } from '@/lib/workspace/activation/worktree-agent-activation-gate'
import { resolveWebSessionVisibleTabId } from '@/runtime/web-session-tabs-sync/navigation/web-session-focus-intent'
import { watchChatOpenIntent } from '@/lib/agent-session/open/chat-open-intent'
import type { AiVaultSession } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'

import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import type { StructuredAgentLaunchSettlement } from '@/lib/agent-session/launch/continuation/structured-agent-launch-settlement'
import type { NativeChatComposerFocusIntent } from '@/lib/text-input/focus/native-chat-composer-focus-intent'
import type { RuntimeTargetGuard } from '@/runtime/rpc/targets/runtime-target-guard'

const toastTranslated = (...args: Parameters<typeof translate>) => toast.error(translate(...args))

/** A chat the resumed one takes the place of: it opens right after that tab. */
export type AiVaultChatReplacement = {
  afterTabId: string
  /** Told the new tab's id once it opens. */
  focusIntent: NativeChatComposerFocusIntent
  /** Returns false once the user navigated away so delayed preparation never steals focus. */
  current?: () => boolean
  /** Called once; null means no launch began. Return true to suppress the already-handled failure toast. */
  onSettled: (settlement: StructuredAgentLaunchSettlement | null) => boolean
}

export function activateAiVaultResumeWorkspace(
  workspaceId: string,
  executionHostId?: ExecutionHostId,
  targetGuard?: RuntimeTargetGuard
): boolean {
  const options = executionHostId
    ? { executionHostId, ...(targetGuard ? { targetGuard } : {}) }
    : undefined
  return activateAndRevealWorkspace(workspaceId, options) !== false
}

/** Adopt through the eligibility verdict; silent terminal fallback would hide actionable refusals. */
export async function resumeAiVaultSessionInNewChat(
  session: AiVaultSession | { executionHostId: ExecutionHostId; sessionId: string; prepared: true },
  rowAgent: CliConversationRowAgent,
  worktreeId: string,
  requestId: string,
  replacing?: AiVaultChatReplacement,
  owner?: {
    executionHostId: ExecutionHostId
    isCurrent: () => boolean
    targetGuard?: RuntimeTargetGuard
  }
): Promise<void> {
  const isCurrent = () => owner?.isCurrent() !== false
  const targetGuard = owner?.targetGuard
  let stopWatching: (() => void) | undefined
  let awaitingSettlement = false
  try {
    if (!isCurrent()) {
      return void replacing?.onSettled(null)
    }
    const recordingHost = parseRoutableExecutionHostId(session.executionHostId)
    const executionHostId = recordingHost?.kind === 'ssh' ? undefined : recordingHost?.id
    const isPrepared = 'prepared' in session
    const hostId = isPrepared ? session.executionHostId : owner?.executionHostId
    // Search already resolved the recording workspace; the currently selected twin is irrelevant.
    const workspaceOwner = provisional.structuredLaunchOwner(
      { route: 'structured-native-chat', executionHostId: hostId },
      worktreeId
    )
    if (!executionHostId || workspaceOwner?.executionHostId !== executionHostId) {
      throw new Error('The conversation workspace is no longer on its recording host.')
    }
    const activate = () => activateAiVaultResumeWorkspace(worktreeId, executionHostId, targetGuard)
    // Only legacy shared homes need readying; the create picks the account, and its refusal names the owning chat.
    const fromLegacyHome = !isPrepared && isLegacySharedCodexHome(session.codexHome)
    // Watch before preparation: legacy Codex repinning can mutate the selected host's filesystem.
    const controller = owner ? new AbortController() : undefined
    if (controller) {
      stopWatching = useAppStore.subscribe(() => (isCurrent() ? undefined : controller.abort()))
    }
    // Reuse terminal preparation to repin Codex rows from legacy shared homes before host lookup.
    const prepared = !fromLegacyHome
      ? session
      : prepareAiVaultSessionForResume(
          session,
          guardedAiVaultResumeRequest(executionHostId, targetGuard, controller?.signal)
        )
    const send = !replacing && !isPrepared && agentActionSender(worktreeId, executionHostId)
    if (send) {
      const { sessionId } = await prepared
      if (isCurrent()) {
        await send({ action: 'resume', agent: rowAgent, sessionId }, requestId)
      }
      return
    }
    const intent = replacing ? undefined : watchChatOpenIntent()
    let stopIntentOnReturn = true
    try {
      const [preparedSession, agent] = await Promise.all([
        prepared,
        adoptingAgentOnHost(rowAgent, worktreeId, executionHostId, isCurrent)
      ])
      if (!isCurrent() || replacing?.current?.() === false || intent?.moved()) {
        return void replacing?.onSettled(null)
      }
      const plan = adoptAgentSessionLaunchVerdict({
        route: 'structured-native-chat',
        requestId,
        agent,
        worktreeId,
        executionHostId,
        resumeFrom: { providerSessionId: preparedSession.sessionId }
      })
      const selection = useAppStore.getState()
      const waitForCreate = workspaceHasSleepingAgentSessions(selection, worktreeId)
      let openedTabId: string | null = null
      let dropOpenedTab = false
      const dropChat = (): void => {
        dropOpenedTab = true
        if (openedTabId) {
          const tabId = openedTabId
          openedTabId = null
          useAppStore.getState().closeUnifiedTab(tabId)
        }
      }
      const launch = provisional.beginStructuredAgentSessionProvisionalLaunch({
        plan,
        // Cancellation stops preparation; the captured fence also covers requests already in the main queue.
        hooks: { signal: controller?.signal, beforeCreate: isCurrent, targetGuard },
        ...(replacing
          ? {
              afterTabId: replacing.afterTabId,
              focusIntent: replacing.focusIntent,
              ...(replacing.current ? { canOpenAdmitted: replacing.current } : {})
            }
          : {
              canOpenAdmitted: () => !intent?.moved(),
              onTabOpenSettled: (tabId) => {
                openedTabId = tabId
                return dropOpenedTab ? dropChat() : undefined
              }
            }),
        beforeOpen: () =>
          isCurrent() &&
          replacing?.current?.() !== false &&
          !intent?.moved() &&
          (waitForCreate ||
            (useAppStore.getState().activeWorktreeId === worktreeId &&
              useAppStore.getState().activeWorkspaceExecutionHostId === executionHostId) ||
            (intent ? intent.navigate(activate) : activate()))
      })
      if (!launch) {
        return void replacing?.onSettled(null)
      }
      stopIntentOnReturn = false
      awaitingSettlement = true
      void launch.settlement
        .then(async (settlement) => {
          if (!isCurrent()) {
            return void replacing?.onSettled({ kind: 'cancelled', sessionId: null })
          }
          const moved = intent?.moved() ?? false
          intent?.stop()
          const state = useAppStore.getState()
          const selectionUnchanged =
            state.activeWorktreeId === selection.activeWorktreeId &&
            state.activeWorkspaceExecutionHostId === selection.activeWorkspaceExecutionHostId &&
            state.activeView === selection.activeView &&
            state.worktreeNavHistory === selection.worktreeNavHistory &&
            state.worktreeNavHistoryIndex === selection.worktreeNavHistoryIndex &&
            resolveWebSessionVisibleTabId(state, selection.activeWorktreeId ?? '') ===
              resolveWebSessionVisibleTabId(selection, selection.activeWorktreeId ?? '')
          if (
            waitForCreate &&
            settlement.kind === 'structured' &&
            !moved &&
            (state.activeWorktreeId !== worktreeId ||
              state.activeWorkspaceExecutionHostId !== executionHostId) &&
            selectionUnchanged
          ) {
            activate()
          }
          const handled = replacing?.onSettled(settlement) === true
          if (settlement.kind === 'failed' && !settlement.notified && !handled) {
            const conversationOwner =
              !replacing && launchFailure.structuredLaunchConversationOwner(settlement.error)
            if (conversationOwner) {
              if (
                moved ||
                (waitForCreate && selection.activeWorktreeId !== worktreeId && !selectionUnchanged)
              ) {
                dropChat()
                return
              }
              const openOwner = async (): Promise<void> => {
                const opened = await activateAiVaultStructuredSession(
                  { structuredSession: conversationOwner },
                  { retry: openOwner, onSuperseded: dropChat },
                  workspaceOwner.target,
                  isCurrent,
                  undefined,
                  targetGuard
                )
                return opened ? dropChat() : undefined
              }
              return openOwner()
            }
            notifyResumeInChatFailure(settlement.error, rowAgent)
          }
        })
        .finally(() => stopWatching?.())
    } finally {
      if (stopIntentOnReturn) {
        intent?.stop()
      }
    }
  } catch (error) {
    if (isCurrent()) {
      notifyResumeInChatFailure(error, rowAgent)
    }
    replacing?.onSettled(null)
  } finally {
    if (!awaitingSettlement) {
      stopWatching?.()
    }
  }
}

/** Try chats until one is not refused; an unreachable host keeps the requested chat so its launch reports the error. */
export async function adoptingAgentOnHost(
  rowAgent: CliConversationRowAgent,
  worktreeId: string,
  executionHostId?: ExecutionHostId,
  isCurrent?: () => boolean
): Promise<TuiAgent> {
  const [first, ...rest] = CLI_CONVERSATION_ADOPTING_AGENTS[rowAgent]
  const owner = provisional.structuredLaunchOwner(
    { route: 'structured-native-chat', ...(executionHostId ? { executionHostId } : {}) },
    worktreeId
  )
  const selector = toRuntimeWorktreeSelector(worktreeId)
  let agent: TuiAgent = first
  for (const next of rest) {
    if (isCurrent?.() === false) {
      throw new Error('session_search_host_changed')
    }
    const admission = owner && (await admitStructuredLaunchOnHost(owner.target, selector, agent))
    if (!admission || admission.kind !== 'declined') {
      return agent
    }
    agent = next
  }
  return agent
}

/** Ownership conflicts and missing account-home conversations need actionable errors, not generic terminal preparation failures. */
function notifyResumeInChatFailure(error: unknown, rowAgent: CliConversationRowAgent): void {
  const failure = launchFailure.structuredLaunchFailure(error)
  const identityRequired = failure?.code === 'agent_session_identity_required'
  const conflict = hasRuntimeRpcErrorCode(error, 'agent_session_conflict')
  if (conflict || failure?.code === 'agent_session_conflict') {
    if (failure?.details?.reason === 'conversationHeldElsewhere' && !failure.owner) {
      toast.error(cliConversationExitGuidance(rowAgent))
    } else {
      toastTranslated(
        'auto.components.right.sidebar.AiVaultPanel.resumeInChatConflict',
        'Another chat is already holding this conversation.'
      )
    }
    return
  }
  if (workerGuard.isWorkerTaskOpenRefusal(failure)) {
    toast.error(workerGuard.workerTaskOpenToastMessage())
    return
  }
  if (identityRequired && failure.details?.reason === 'transcriptNotFound') {
    toastTranslated(
      'components.native-chat.resumeInNewChat.notSavedYet',
      "{{agent}} hasn't saved this conversation yet. Try again after it replies.",
      { agent: agentLabel(rowAgent) }
    )
    return
  }
  // The host refuses this before any chat opens, so the toast says where it was saved.
  if (identityRequired && failure.details?.otherFolder) {
    toast.error(agentSessionWriteFailureText(failure, 'read-history'))
    return
  }
  const missingIdentity = hasRuntimeRpcErrorCode(error, 'agent_session_identity_required')
  if (identityRequired || missingIdentity) {
    toastTranslated(
      'auto.components.right.sidebar.AiVaultPanel.resumeInChatTranscriptMissing',
      "This conversation's history could not be loaded, so it cannot be resumed in chat."
    )
    return
  }
  toastTranslated(
    'auto.components.right.sidebar.AiVaultPanel.resumeInChatFailed',
    'Could not resume this session in a new chat.'
  )
}
