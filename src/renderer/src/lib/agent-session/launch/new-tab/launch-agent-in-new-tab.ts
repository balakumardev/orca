import { workspaceMemberReason } from '@/lib/workspace/ownership/bot-member-limit'
import { refuseAgentTabLaunch } from './launch-agent-tab-refusal'
import type { LaunchAgentInNewTabArgs } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab-args'
import { useAppStore } from '@/store/index'
import { toast } from 'sonner'
import {
  agentLaunchCheckSettingsMessage,
  notifyAgentLaunchFailure
} from '@/lib/agent-session/launch/failure/agent-launch-failure'
import { promptWithImagePaths } from '@/lib/agent-session/launch/prompt/launch-prompt-images'
import { snapshotAgentTabLaunchArgs } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab-args'
import {
  isTuiAgent,
  TUI_AGENT_CONFIG
} from '../../../../../../shared/agent-launch/catalog/tui-agent-config'
import { agentTabLaunchStore } from '@/lib/agent-session/launch/new-tab/launch-agent-execution-context'
import { launchStructuredAgentFromNewTab } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab-structured-route'
import { workspaceKindForWorktreeId } from '../../../../../../shared/agent-launch/contracts/workspace-launch-kind'
import { launchOnceHostAnswered, routeNewTabLaunch } from './launch-agent-in-new-tab-host-agents'
import type { AgentTabLaunchOutcome } from './launch-agent-in-new-tab-host-agents'
import { tryLaunchCustomCliAgentInNewTab } from './launch-custom-cli-agent-in-new-tab'
import { launchClassicTuiAgentInNewTab } from './launch-classic-tui-agent-in-new-tab'

/**
 * Create a new terminal tab and queue the agent's launch command, optionally
 * with an initial prompt.
 *
 * Submission mode follows `promptInjectionMode`: argv/flag agents fold the
 * prompt into the launch command; followup-path agents launch empty and get a
 * post-ready draft paste. Callers can override via `promptDelivery`.
 *
 * Returns `null` for cancellation; preparation failures return a notified refusal.
 */
export function launchAgentInNewTabWithOutcome(
  args: LaunchAgentInNewTabArgs,
  notifyFailure = true
): AgentTabLaunchOutcome {
  const memberReason = workspaceMemberReason(useAppStore.getState(), args.worktreeId)
  if (memberReason) {
    // A Member's own way to an agent is a chat with the bot, which the menus and keys start first.
    return refuseAgentTabLaunch(args, memberReason, () => toast.error(memberReason), notifyFailure)
  }
  const notify = () => notifyAgentLaunchFailure(args.agent)
  try {
    return openAgentInNewTab(args, notifyFailure, notify)
  } catch {
    return refuseAgentTabLaunch(args, agentLaunchCheckSettingsMessage(), notify, notifyFailure)
  }
}

function openAgentInNewTab(
  args: LaunchAgentInNewTabArgs,
  notifyFailure: boolean,
  notify: () => void
): AgentTabLaunchOutcome {
  // Declined-chat recovery can resume after its captured host has already changed.
  args.targetGuard?.assertCurrent(args.workspaceExecutionHostId)
  args = snapshotAgentTabLaunchArgs(args)
  const {
    agent,
    worktreeId,
    groupId,
    prompt,
    sessionOptions,
    initialCwd,
    promptDelivery = 'auto-submit',
    onPromptDelivered
  } = args
  const store = agentTabLaunchStore(useAppStore.getState(), args)
  const trimmedPrompt = prompt?.trim() ?? ''
  const hasPrompt = trimmedPrompt.length > 0
  const isFollowupPath =
    isTuiAgent(agent) && TUI_AGENT_CONFIG[agent].promptInjectionMode === 'stdin-after-start'
  // Why: a followup-path agent gets its prompt pasted unsubmitted after start, so route it as a draft.
  const routePromptDelivery =
    hasPrompt && isFollowupPath && promptDelivery === 'auto-submit' ? 'draft' : promptDelivery
  // Resolve structured ownership first; only terminal routes plan CLI arguments.
  const route = routeNewTabLaunch(store, args, {
    agent,
    requestedSurface: args.requestedSurface,
    preferredSurface: args.preferredSurface,
    selectedExecutionHostId: args.selectedExecutionHostId,
    workspace: { kind: workspaceKindForWorktreeId(worktreeId), worktreeId },
    prompt: trimmedPrompt,
    ...(args.promptAttachments ? { promptAttachments: args.promptAttachments } : {}),
    promptDelivery: routePromptDelivery,
    tuiCustomization: { cwd: initialCwd },
    ...(sessionOptions ? { launchOptions: sessionOptions } : {}),
    ...(args.chatSessionOptions !== undefined
      ? { chatLaunchOptions: args.chatSessionOptions }
      : {}),
    onPromptDelivered,
    ...(args.promptKeptByCaller ? { promptKeptByCaller: true as const } : {})
  })
  if ('awaited' in route) {
    return launchOnceHostAnswered(
      route,
      args,
      (next) => launchAgentInNewTabWithOutcome(next, notifyFailure),
      notifyFailure && !args.presentsRefusal ? notify : undefined
    )
  }
  const { plan } = route
  if (plan?.route === 'structured-native-chat') {
    const structured = launchStructuredAgentFromNewTab({
      plan,
      worktreeId,
      ...(args.focusIntent ? { focusIntent: args.focusIntent } : {}),
      ...(groupId ? { groupId } : {}),
      ...(args.beforeSurfaceOpen ? { beforeSurfaceOpen: args.beforeSurfaceOpen } : {}),
      ...(args.opensChatBehind ? { activate: false as const } : {}),
      ...(args.onStructuredHostDeclined ? { onHostDeclined: args.onStructuredHostDeclined } : {}),
      // The host's "no" opens this same launch as a terminal, with the caller's arguments.
      openTerminal: (terminalPlan, terminalActivate) =>
        launchAgentInNewTabWithOutcome(
          {
            ...args,
            beforeSurfaceOpen: undefined,
            // A terminal opened behind the visible chat leaves its refusal to that chat's notice.
            ...(terminalActivate === false
              ? {
                  prompt: undefined,
                  promptAttachments: undefined,
                  activate: false,
                  presentsRefusal: true as const
                }
              : {}),
            requestId: undefined,
            agentSessionLaunchPlan: terminalPlan
          },
          notifyFailure
        )
    })
    if (!structured) {
      args.focusIntent?.cancel()
      return null
    }
    return structured
  }

  if (args.promptAttachments?.length) {
    const named = promptWithImagePaths(trimmedPrompt, args.promptAttachments)
    return openAgentInNewTab(
      { ...args, prompt: named, promptAttachments: undefined },
      notifyFailure,
      notify
    )
  }

  if (!isTuiAgent(agent)) {
    const customOutcome = tryLaunchCustomCliAgentInNewTab(store, args, notifyFailure)
    return customOutcome !== undefined
      ? customOutcome
      : refuseAgentTabLaunch(args, agentLaunchCheckSettingsMessage(), notify, notifyFailure)
  }
  return launchClassicTuiAgentInNewTab({
    agent,
    args,
    hasPrompt,
    isFollowupPath,
    notify,
    notifyFailure,
    promptDelivery,
    store,
    trimmedPrompt
  })
}
