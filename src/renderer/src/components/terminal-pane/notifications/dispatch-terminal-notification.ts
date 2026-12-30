import {
  resolveTerminalNotificationOwner,
  type TerminalNotificationBinding
} from '../../../attention/notification-subject-owner'
import {
  notificationExecutionHostForOwner,
  notificationWorkspaceExecutionHostForOwner,
  notificationSourceForOwner
} from '../../../../../shared/notifications/notification-source'
import { useAppStore } from '../../../store/index'
import {
  terminalNotificationRequests,
  threadMessageIdentity
} from '#shared/notifications/thread-snooze'
import {
  isSnoozedFinish,
  isSnoozedFinishBell
} from '@/components/sidebar/threads/snooze/is-snoozed-finish'
import { isWorktreeNotificationDeliveryMuted } from '@/attention/worktree-notification-mute'
import { resolveExplicitTerminalTitleAgentType as resolveCommittedTitleAgentType } from '../../../../../shared/agent-status/title/terminal-title-agent-type'
import { buildAgentNotificationId } from '../../../../../shared/agent-status/presentation/agent-notification-id'
import { agentTurnNotificationFields } from '../../../../../shared/notifications/agent-turn-notification-fields'
import { shareCompatibleTitleIdentityGroup } from '../../../../../shared/agent-status/title/agent-title-owner'
import { isFreshNonDoneAgentStatus } from '../../../../../shared/agent-status/contracts/agent-status-freshness'
import type {
  AgentStatusEntry,
  AgentStatusState
} from '../../../../../shared/agent-status/contracts/agent-status-types'
import {
  isCoordinatorOnlyNews,
  withApprovalTitle
} from '../../../../../shared/orchestration/workers/dispatched-worker-attention'
import { isBotSpawnedNewsMuted } from '../../../../../shared/bots/work/bot-spawned-agent-mute'
import {
  executionHostIdForNotificationOwner,
  readBotWorkspacePlace,
  terminalBellBotSpawnedNews
} from '@/attention/bot-spawned-agent'
import { readRuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import { canonicalOrchestrationForRow } from '../../../runtime/agent-orchestration/visible-agent-orchestration'
import {
  readNotificationConversationTitle,
  readNotificationPaneTitle
} from './read-notification-pane-title'
import { isSupersededAgentCompletionSnapshot } from '../agent-completion/agent-completion-snapshot-staleness'
import { isAutoApprovedAntigravityPermission } from './antigravity-auto-approved-permission'
import type {
  AgentCompletionDispatchMeta,
  AgentCompletionStatusSnapshot
} from '../agent-completion/agent-completion-coordinator-types'
import type { NotificationDispatchResult } from '../../../../../shared/notifications/notification-settings-types'
import { getNotificationWorkspaceLabels } from '../../../attention/notification-workspace-labels'
import { createTerminalAttentionSurface } from './terminal-attention-surface'
import {
  applyAgentAttention,
  resolveAgentAttention,
  type AgentAttentionDeliveryRequest
} from '../../../attention/agent-attention-policy'
import {
  deliverAgentAttentionNotification,
  readAgentAttentionNotificationSound
} from '../../../attention/agent-attention-notification-delivery'
import { recordAgentFinishDropped } from '@/attention/agent-finish-drop-breadcrumb'

const AGENT_NOTIFICATION_SNAPSHOT_MAX_AGE_MS = 10_000

/** Only a hook row proves a finish its coordinator hears about; a title waiting for approval outranks one. */
function completionTurnState(
  event: TerminalNotificationEvent,
  agentStatus: Pick<AgentStatusEntry, 'state'> | undefined
): AgentStatusState | undefined {
  // A title-only stop, or an agent that died mid-turn, reported to no one, so the person hears it.
  return withApprovalTitle(agentStatus?.state, event.terminalTitle)
}

function agentSnapshotMatchesExplicitTitle(
  snapshot: { agentType?: string | null } | undefined,
  explicitTitleAgentType: string | null
): boolean {
  return !snapshot || !explicitTitleAgentType || snapshot.agentType === explicitTitleAgentType
}

function hasFreshActiveHookStatus(
  snapshot: Pick<AgentStatusEntry, 'state' | 'updatedAt' | 'agentType'> | undefined,
  explicitTitleAgentType: string | null
): boolean {
  // Pi titles can wrap a live OMP hook; compatible-group frames do not prove pane reuse.
  const titleNamesDifferentKnownAgent =
    explicitTitleAgentType &&
    snapshot?.agentType &&
    snapshot.agentType !== 'unknown' &&
    !shareCompatibleTitleIdentityGroup(snapshot.agentType, explicitTitleAgentType)
  return Boolean(isFreshNonDoneAgentStatus(snapshot) && !titleNamesDifferentKnownAgent)
}

export type TerminalNotificationEvent = TerminalNotificationBinding & {
  source: 'terminal-bell' | 'agent-task-complete'
  terminalTitle?: string
  agentStatusSnapshot?: AgentCompletionStatusSnapshot
  agentCompletionSource?: AgentCompletionDispatchMeta['source']
  /** Main delegated this hook to a fallback window while the owning main window is closed. */
  ownerWindowClosed?: boolean
  /** Main's answer to the delivery request this event sends (null: no answer). */
  onDispatchResult?: (result: NotificationDispatchResult | null) => void
}

function completionThread(
  event: TerminalNotificationEvent,
  turnState: AgentStatusState | undefined,
  status: AgentCompletionStatusSnapshot | undefined,
  stored: AgentStatusEntry | undefined,
  readOrchestration: () => ReturnType<typeof canonicalOrchestrationForRow>
) {
  // An unreported process death still needs to reach the person.
  if (
    event.source !== 'agent-task-complete' ||
    (event.agentCompletionSource === 'process-exit' && !status)
  ) {
    return
  }
  return {
    provider: status?.hostMessage?.provider ?? stored?.providerSession?.id,
    dispatch:
      turnState === 'waiting' || turnState === 'blocked'
        ? readOrchestration()?.dispatchId
        : undefined,
    ...(status?.hostMessage ??
      stored?.mirroredSubmission ??
      threadMessageIdentity(stored ?? status, stored?.updatedAt, true)),
    faultAt: status?.turnEndedAt ?? status?.mainAgent?.stateStartedAt ?? status?.stateStartedAt,
    requests: terminalNotificationRequests(turnState, status)
  }
}

/** Stable dispatcher reads labels at dispatch time to avoid per-pane store subscriptions and fresh allWorktrees arrays. */
export function dispatchTerminalNotification(
  worktreeId: string,
  event: TerminalNotificationEvent
): boolean {
  const state = useAppStore.getState()
  let owner: ReturnType<typeof resolveTerminalNotificationOwner> | undefined
  const resolveOwner = () => (owner ??= resolveTerminalNotificationOwner(state, worktreeId, event))
  const dropFinish = (cause: Parameters<typeof recordAgentFinishDropped>[0]): false => {
    recordAgentFinishDropped(cause, { workspaceId: worktreeId, paneKey: event.paneKey })
    return false
  }
  const isCompletion = event.source === 'agent-task-complete'
  const isBell = event.source === 'terminal-bell'
  const terminalTitle =
    event.terminalTitle ??
    (isBell ? readNotificationPaneTitle(state, worktreeId, event.paneKey) : null)
  // Explicit completion-title identity rejects other-agent snapshot prompts/timing as pane-reuse residue.
  const explicitTitleAgentType =
    isCompletion && event.terminalTitle ? resolveCommittedTitleAgentType(event.terminalTitle) : null
  const storedAgentStatus =
    isCompletion && event.paneKey ? state.agentStatusByPaneKey.get(event.paneKey) : undefined
  const storedMatches = agentSnapshotMatchesExplicitTitle(storedAgentStatus, explicitTitleAgentType)
  const eventAgentStatusSnapshot =
    isCompletion &&
    agentSnapshotMatchesExplicitTitle(event.agentStatusSnapshot, explicitTitleAgentType)
      ? event.agentStatusSnapshot
      : undefined
  const freshStoredAgentStatus =
    storedAgentStatus &&
    Date.now() - storedAgentStatus.updatedAt <= AGENT_NOTIFICATION_SNAPSHOT_MAX_AGE_MS &&
    storedMatches
      ? storedAgentStatus
      : undefined
  // A launch restores the accepted turn; only later agent evidence can finish another one.
  if (
    isCompletion &&
    storedAgentStatus?.state === 'done' &&
    storedAgentStatus.observation?.origin === 'launch' &&
    storedMatches &&
    (!eventAgentStatusSnapshot ||
      eventAgentStatusSnapshot.stateStartedAt === storedAgentStatus.stateStartedAt)
  ) {
    return dropFinish('resume-restatement')
  }
  if (
    isCompletion &&
    event.agentCompletionSource !== 'process-exit' &&
    !eventAgentStatusSnapshot &&
    hasFreshActiveHookStatus(storedAgentStatus, explicitTitleAgentType)
  ) {
    // Confirmed exit proves completion even when a title-only idle signal races behind active hook state.
    return dropFinish('fresh-active-hook-status')
  }
  // A dead process may never emit done; stale active hooks cannot label its completion prompt/state.
  const agentStatus = isCompletion
    ? (eventAgentStatusSnapshot ??
      (event.agentCompletionSource === 'process-exit' && freshStoredAgentStatus?.state !== 'done'
        ? undefined
        : freshStoredAgentStatus))
    : undefined
  if (
    isCompletion &&
    (isSupersededAgentCompletionSnapshot(storedAgentStatus, eventAgentStatusSnapshot) ||
      isAutoApprovedAntigravityPermission(
        agentStatus,
        event.paneKey ? state.agentLaunchConfigByPaneKey[event.paneKey] : undefined
      ))
  ) {
    return dropFinish('superseded-snapshot')
  }
  const agentNotificationStateStartedAt =
    eventAgentStatusSnapshot?.stateStartedAt ?? freshStoredAgentStatus?.stateStartedAt
  const turnState = completionTurnState(event, agentStatus)
  const readOrchestration = () =>
    event.paneKey === undefined ? undefined : canonicalOrchestrationForRow(state, event.paneKey)
  const botNews = isCompletion
    ? { agentState: turnState, toolName: agentStatus?.toolName }
    : terminalBellBotSpawnedNews(state, event.paneKey, terminalTitle ?? undefined)
  const attentionDecision = resolveAgentAttention(
    {
      subject: { workspaceId: worktreeId, surfaceKey: event.paneKey },
      reason: isCompletion ? 'agent-completion' : 'terminal-bell',
      settlesTurn: isCompletion,
      // Fresh accepted hooks can arrive before inactive-worktree PTY hydration; title/BEL-only completion still requires live surface evidence.
      hasFreshActivityEvidence: Boolean(agentStatus),
      coordinatorOnlyNews: () =>
        isCompletion && isCoordinatorOnlyNews(turnState, readOrchestration),
      botSpawnedNews: () =>
        isBotSpawnedNewsMuted(
          botNews,
          () =>
            readBotWorkspacePlace(state, worktreeId, {
              statuses: readRuntimeStatuses(),
              executionHostId: executionHostIdForNotificationOwner(resolveOwner())
            }),
          readOrchestration
        )
    },
    createTerminalAttentionSurface(
      state,
      event.ownerWindowClosed === true ? { ownerWindowClosed: true } : undefined
    )
  )
  if (!attentionDecision.admitted) {
    if (isCompletion) {
      dropFinish(attentionDecision.cause)
    }
    return false
  }
  if (isCompletion && attentionDecision.unread === null) {
    dropFinish('viewed')
  }

  // Desktop settings are applied in main after independent mobile delivery.

  const sound = readAgentAttentionNotificationSound(state.settings ?? {})
  // Reused pane keys must not expose a prior turn’s prompt without a fresh current snapshot.
  // Main classifies needs-input vs finished from these, so they follow the state the attention decision used.
  const agentSnapshot = isCompletion
    ? agentTurnNotificationFields(agentStatus, turnState, explicitTitleAgentType)
    : {}
  const notificationId = isCompletion
    ? buildAgentNotificationId({
        worktreeId,
        paneKey: event.paneKey,
        // Carry hook timing after PTY teardown so OS/unread events share the same dismissible identity.
        stateStartedAt: agentNotificationStateStartedAt
      })
    : null

  const conversationTitle = isCompletion
    ? readNotificationConversationTitle(
        state,
        worktreeId,
        event.paneKey,
        agentStatus,
        explicitTitleAgentType,
        freshStoredAgentStatus?.providerSession?.id ??
          (storedAgentStatus &&
          storedMatches &&
          storedAgentStatus.agentType === (agentStatus?.agentType ?? explicitTitleAgentType)
            ? storedAgentStatus.providerSession?.id
            : undefined)
      )
    : null
  const thread = completionThread(
    event,
    turnState,
    agentStatus,
    storedAgentStatus,
    readOrchestration
  )
  let requested = false
  const requestDelivery = (request: AgentAttentionDeliveryRequest): void => {
    requested = true
    const owner = resolveOwner()
    const executionHost = notificationExecutionHostForOwner(owner)
    deliverAgentAttentionNotification(
      {
        source: event.source,
        ...(notificationId ? { notificationId } : {}),
        worktreeId: request.workspaceId,
        workspaceExecutionHostId: notificationWorkspaceExecutionHostForOwner(owner),
        ...(executionHost ? { executionHost } : {}),
        paneKey: request.subjectKey ?? undefined,
        ...getNotificationWorkspaceLabels(state, request.workspaceId, terminalTitle ?? undefined),
        notificationSourceId: notificationSourceForOwner(owner, state),
        terminalTitle: terminalTitle ?? undefined,
        ...(conversationTitle ? { conversationTitle } : {}),
        isActiveWorktree: request.workspaceIsActive,
        ...(thread && { thread }),
        ...agentSnapshot
      },
      sound,
      event.onDispatchResult
    )
  }

  const snoozed = event.source === 'terminal-bell' && isSnoozedFinishBell(worktreeId, event.paneKey)
  if (snoozed) {
    return requested
  }
  if (
    thread !== undefined &&
    isSnoozedFinish(event.paneKey, turnState, agentSnapshot.agentTurnOutcome, {
      ...thread,
      workspace: worktreeId,
      host: executionHostIdForNotificationOwner(
        resolveTerminalNotificationOwner(state, worktreeId, event)
      ),
      agent: agentSnapshot.agentType ?? explicitTitleAgentType ?? storedAgentStatus?.agentType
    })
  ) {
    return requested
  }
  // Why: per-worktree mute stops at the interruptions (OS banner, sound, mobile
  // push, tray dot); the unread writes above the delivery still run.
  const deliveryMuted = isWorktreeNotificationDeliveryMuted(state, worktreeId)
  applyAgentAttention(attentionDecision, {
    unread: state.markAgentAttentionUnread,
    requestDelivery: deliveryMuted ? () => {} : requestDelivery
  })
  return requested
}
