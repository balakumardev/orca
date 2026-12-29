import { showAgentPaneUnavailable } from '@/lib/agent-status/presentation/stale-agent-row'
import { translate } from '@/i18n/i18n'
import { toast } from 'sonner'
import {
  activateAndRevealWorkspace,
  activateAndRevealWorktree
} from '../../workspace/activation/worktree-activation'
import { activateWslMovedWorkspace } from '../../workspace/activation/wsl-moved-chat-activation'
import { selectWorkspaceShown } from '../../workspace/creation/worktree-creation-surface'
import { useAppStore } from '@/store/index'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type {
  StructuredSessionOpenSource,
  StructuredSessionOpenResult
} from '../../../../../shared/agent-session/view/open-structured-agent-session'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { RuntimeTargetGuard } from '@/runtime/rpc/targets/runtime-target-guard'
import { nativeChatRestartStillStarting } from '@/components/native-chat-recovery/offers/native-chat-restart-runtimes'
import { showChatOpenUnavailable, type ChatOpenUnavailable } from './chat-open-failure-toast'
import { openingSessionId } from './structured-session-restore'
import { selectsOtherHost } from './structured-session-open-host'
import { parseWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'

/** `terminalGone` replaces the shared pane-unavailable notice for callers that name the agent themselves;
 *  `notLocated` the one for an agent its host answered it cannot find. */
export type StructuredSessionOpenFeedback = {
  unavailable: (agent?: string, context?: ChatOpenUnavailable) => void
  gone: (agent?: string) => void
  hostCannotOpen: (agent?: string) => void
  ended?: (agent?: string) => void
  terminalGone?: () => void
  notLocated?: (agent?: string) => void
}

/** The open remedies' words, so labelled opens (the orchestration panel) say the same thing. */
export const structuredSessionOpenFeedbackText = {
  gone: () =>
    translate(
      'auto.lib.activateAiVaultStructuredSession.gone',
      'This chat is no longer on this host, so it cannot be reopened here.'
    ),
  hostCannotOpen: () =>
    translate(
      'auto.lib.activateAiVaultStructuredSession.hostCannotOpen',
      "This chat can't be reopened until Orca is updated."
    ),
  permissionDenied: () =>
    translate('auto.lib.activateAiVaultStructuredSession.permissionDenied', 'Permission denied.'),
  notLocated: (agent?: string) =>
    agent
      ? translate(
          'auto.lib.activateAiVaultStructuredSession.notLocatedNamed',
          "Orca can't find where {{agent}} is running, so it can't open it.",
          { agent }
        )
      : translate(
          'auto.lib.activateAiVaultStructuredSession.notLocated',
          "Orca can't find where this agent is running, so it can't open it."
        )
}

export const structuredSessionOpenFeedback: StructuredSessionOpenFeedback = {
  unavailable: (agent, context) => showChatOpenUnavailable(context, agent),
  gone: () => toast.error(structuredSessionOpenFeedbackText.gone()),
  hostCannotOpen: () => toast.error(structuredSessionOpenFeedbackText.hostCannotOpen())
}

export function presentDesktopStructuredSession(
  result: StructuredSessionOpenResult,
  source: StructuredSessionOpenSource,
  deps: StructuredSessionOpenFeedback,
  pairedHostId: ExecutionHostId | null,
  opening: { owner: RuntimeClientTarget; retry?: () => Promise<unknown> },
  targetGuard?: RuntimeTargetGuard
): void {
  if (result.kind === 'opened') {
    if (result.tab.inOwnerWindow) {
      return
    }
    const workspace = result.target.worktreeId
    const state = useAppStore.getState()
    // Settings, another page or a creation sheet may cover the chat's own workspace; its tab is selected but not shown.
    // A same-id twin on another host can be selected while the chat lives on this one.
    const otherHostSelected = selectsOtherHost(
      state.activeWorkspaceExecutionHostId,
      pairedHostId,
      workspace
    )
    const onPairedHost = pairedHostId !== null && pairedHostId !== LOCAL_EXECUTION_HOST_ID
    if (
      (!selectWorkspaceShown(state, workspace) || otherHostSelected) &&
      // A moved WSL workspace is this machine's; it never stands in for a paired host's copy.
      (onPairedHost || !activateWslMovedWorkspace(workspace))
    ) {
      // A known host is named so a same-id twin on another computer is never the one shown; folder
      // workspaces go through the workspace form, which a worktree-only reveal refuses.
      if (parseWorkspaceKey(workspace)?.type === 'folder') {
        activateAndRevealWorkspace(workspace, {
          ...(pairedHostId ? { executionHostId: pairedHostId, providesInitialSurface: true } : {}),
          ...(targetGuard ? { targetGuard } : {})
        })
      } else if (pairedHostId) {
        activateAndRevealWorktree(workspace, {
          executionHostId: pairedHostId,
          providesInitialSurface: true,
          ...(targetGuard ? { targetGuard } : {})
        })
      } else {
        activateAndRevealWorktree(workspace, targetGuard ? { targetGuard } : undefined)
      }
    }
  } else if (result.kind === 'failed') {
    const agent = source.kind === 'sender' ? (source.displayName ?? '') : (source.agent ?? '')
    if (result.failure.reason === 'workspace-missing') {
      toast.error(
        result.failure.workspaceKind === 'folder'
          ? translate(
              'auto.lib.activateAiVaultStructuredSession.folderWorkspaceRemoved',
              'The folder workspace was removed.'
            )
          : result.failure.workspaceKind === 'project'
            ? translate(
                'auto.lib.activateAiVaultStructuredSession.projectRemoved',
                'The project was removed from Orca.'
              )
            : translate(
                'auto.lib.activateAiVaultStructuredSession.worktreeDeleted',
                'The worktree was deleted.'
              )
      )
    } else if (
      deps.ended &&
      (result.failure.reason === 'gone' ||
        (result.failure.reason === 'unknown' && source.kind === 'sender'))
    ) {
      deps.ended(agent)
    } else if (result.failure.reason === 'gone') {
      if (result.failure.surface === 'terminal') {
        const terminalGone = deps.terminalGone ?? showAgentPaneUnavailable
        terminalGone()
      } else {
        deps.gone(agent)
      }
    } else if (result.failure.reason === 'unsupported') {
      if (result.failure.code === 'forbidden') {
        toast.error(structuredSessionOpenFeedbackText.permissionDenied())
      } else {
        deps.hostCannotOpen(agent)
      }
    } else if (result.failure.reason === 'unknown' && source.kind === 'sender') {
      // The host answered and found no chat or terminal for this agent: no session is pending.
      if (deps.notLocated) {
        deps.notLocated(agent)
      } else {
        toast.error(structuredSessionOpenFeedbackText.notLocated(agent))
      }
    } else {
      const sessionId = openingSessionId(source)
      const { code, detail } = result.failure
      const { retry } = opening
      deps.unavailable(agent, {
        starting: !!sessionId && nativeChatRestartStillStarting(opening.owner, sessionId),
        detail: detail ?? code,
        retry:
          retry &&
          (() =>
            void Promise.resolve()
              .then(retry)
              .catch(() => {}))
      })
    }
  }
}
