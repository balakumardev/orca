import { invalidTerminalArgsMessage } from '../../../workspace/creation/work-item/launch-work-item-direct-messages'
import { agentLaunchCheckSettingsMessage } from '@/lib/agent-session/launch/failure/agent-launch-failure'
import { planLaunchAgentStartupPrompt } from '@/lib/agent-session/launch/prompt/launch-agent-startup-prompt-plan'
import { persistAgentLaunchTabOrder } from '@/lib/agent-session/launch/pane/launch-agent-tab-order'
import { tuiAgentToAgentKind } from '../../../../../../shared/agent-status/identity/agent-kind'
import { seedNativeChatLaunchDraftForAgentTab } from '@/lib/agent-session/launch/prompt/agent-launch-prompt-delivery'
import { pasteAgentLaunchPromptOnceReady } from '@/lib/agent-session/launch/prompt/launch-agent-tab-prompt-paste'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { isWebRuntimeSessionActive } from '@/runtime/web-session-tabs-sync/identity/web-runtime-session-environment'
import { launchAgentInWebHostTab } from '@/lib/agent-session/launch/new-tab/launch-agent-web-host-tab'
import { resolveAgentStartupPlanInputs } from '../../../../../../shared/agent-launch/startup/agent-startup-plan-inputs'
import { readAgentLaunchPreferencesForWorktree } from '@/runtime/agent-launch-settings/use-host-agent-launch-preferences'
import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import { resolveAgentLaunchExecutionContext } from '@/lib/agent-session/launch/new-tab/launch-agent-execution-context'
import { refuseAgentTabLaunch, refuseUnavailableAgentTabLaunch } from './launch-agent-tab-refusal'
import {
  launchNewTabPromptThroughHost,
  newTabPromptLaunchesThroughHost
} from '@/lib/agent-session/launch/new-tab/launch-agent-new-tab-host-route'
import type { LaunchAgentInNewTabArgs } from './launch-agent-in-new-tab-args'
import type { AgentTabLaunchOutcome } from './launch-agent-in-new-tab-host-agents'
import { toast } from 'sonner'
import type { useAppStore } from '@/store/index'

type Store = ReturnType<typeof useAppStore.getState>

export type ClassicTuiLaunchInput = {
  agent: TuiAgent
  args: LaunchAgentInNewTabArgs
  hasPrompt: boolean
  isFollowupPath: boolean
  notify: () => void
  notifyFailure: boolean
  promptDelivery: NonNullable<LaunchAgentInNewTabArgs['promptDelivery']>
  store: Store
  trimmedPrompt: string
}

/** Opens the classic TUI agent terminal route, choosing host publishing and prompt delivery. */
export function launchClassicTuiAgentInNewTab(input: ClassicTuiLaunchInput): AgentTabLaunchOutcome {
  const {
    agent,
    args,
    hasPrompt,
    isFollowupPath,
    notify,
    notifyFailure,
    promptDelivery,
    store,
    trimmedPrompt
  } = input
  const {
    worktreeId,
    groupId,
    agentArgs,
    sessionOptions,
    initialCwd,
    trustWorktreeId,
    launchSource,
    quickCommandLabel,
    launchPlatform,
    onPromptDelivered,
    onPromptDeliveryUnconfirmed,
    pendingActivationSpawn,
    beforeSurfaceOpen,
    activate
  } = args
  const executionContext = resolveAgentLaunchExecutionContext(store, {
    worktreeId,
    launchPlatform,
    workspaceExecutionHostId: args.workspaceExecutionHostId
  })
  if ('unavailable' in executionContext) {
    return refuseUnavailableAgentTabLaunch(args, executionContext.unavailable, notifyFailure)
  }
  const { resolvedLaunchPlatform, isRemote, queuedShell } = executionContext
  const terminalShell = queuedShell ?? (resolvedLaunchPlatform === 'win32' ? 'powershell' : 'posix')
  const argsProblem = invalidTerminalArgsMessage(agent, agentArgs, terminalShell)
  if (argsProblem) {
    return refuseAgentTabLaunch(args, argsProblem, () => toast.error(argsProblem), notifyFailure)
  }
  const buildStartup = (
    agentLaunchChoices = readAgentLaunchPreferencesForWorktree(store, worktreeId).agentLaunchChoices
  ) =>
    planLaunchAgentStartupPrompt({
      base: resolveAgentStartupPlanInputs({
        agent,
        settings: { ...store.settings, agentLaunchChoices },
        agentArgs,
        sessionOptions,
        sessionOptionsYieldToAgentArgs: args.sessionOptionsYieldToAgentArgs,
        platform: resolvedLaunchPlatform,
        shell: queuedShell,
        isRemote
      }),
      prompt: trimmedPrompt,
      promptDelivery,
      isFollowupPath
    })
  args.focusIntent?.cancel()
  const runtimeEnvironmentId = runtimeEnvironmentIdOrLocalUnlessTwin(store, worktreeId)
  if (isWebRuntimeSessionActive(runtimeEnvironmentId)) {
    if (beforeSurfaceOpen?.({ kind: 'host-published' }) === false) {
      return null
    }
    const webHostDelivery = launchAgentInWebHostTab({
      agent,
      worktreeId,
      environmentId: runtimeEnvironmentId,
      workspaceExecutionHostId: args.workspaceExecutionHostId,
      // Main must recheck this identity after the queued terminal request is released.
      targetGuard: args.targetGuard,
      groupId,
      cwd: initialCwd,
      ...(trustWorktreeId ? { trustWorktreeId } : {}),
      sessionOptions,
      prompt: trimmedPrompt,
      promptDelivery,
      agentArgs: args.actionAgentArgs === undefined ? agentArgs : undefined,
      actionAgentArgs: args.actionAgentArgs,
      launchPlatform: resolvedLaunchPlatform,
      launchShell: queuedShell,
      viewMode: 'terminal',
      ...(activate === false ? { activate } : {}),
      onPromptDelivered,
      onPromptDeliveryUnconfirmed
    })
    return {
      surface: { kind: 'host-published' },
      terminalCompletion: webHostDelivery,
      pasteDraftAfterLaunch: false,
      ...(hasPrompt ? { promptDeliveryResult: webHostDelivery } : {})
    }
  }

  const { startupPlan, pasteDraftAfterLaunch, submitPastedPrompt } = buildStartup()
  let promptDeliveryResult: Promise<{ delivered: boolean; failureNotified: boolean }> | undefined
  if (!startupPlan) {
    return refuseAgentTabLaunch(args, agentLaunchCheckSettingsMessage(), notify, notifyFailure)
  }

  if (beforeSurfaceOpen?.({ kind: 'local-terminal' }) === false) {
    return null
  }
  if (
    pasteDraftAfterLaunch !== null &&
    newTabPromptLaunchesThroughHost({ promptDelivery, pastesPrompt: true, isRemote })
  ) {
    const launched = launchNewTabPromptThroughHost({
      agent,
      worktreeId,
      ...(groupId ? { groupId } : {}),
      prompt: trimmedPrompt,
      ...(agentArgs !== undefined ? { agentArgs } : {}),
      ...(sessionOptions ? { sessionOptions } : {}),
      ...(initialCwd?.trim() ? { cwd: initialCwd } : {}),
      ...(trustWorktreeId ? { trustWorktreeId } : {}),
      launchSource: launchSource ?? 'tab_bar_quick_launch',
      quickCommandLabel,
      ...(activate === false ? { activate: false } : {}),
      ...(pendingActivationSpawn ? { pendingActivationSpawn: true } : {}),
      pasteContent: pasteDraftAfterLaunch,
      submit: submitPastedPrompt,
      ...(onPromptDelivered ? { onPromptDelivered } : {}),
      ...(onPromptDeliveryUnconfirmed ? { onPromptDeliveryUnconfirmed } : {})
    })
    return {
      surface: { kind: 'local-terminal', tabId: launched.tabId },
      startupPlan,
      pasteDraftAfterLaunch: true,
      promptDeliveryResult: launched.promptDeliveryResult
    }
  }
  const tab = store.createTab(worktreeId, groupId, undefined, {
    launchAgent: agent,
    quickCommandLabel,
    ...(initialCwd?.trim() ? { startupCwd: initialCwd } : {}),
    ...(pendingActivationSpawn ? { pendingActivationSpawn: true } : {}),
    ...(activate === false ? { activate: false } : {}),
    pendingStartup: {
      ...(trustWorktreeId ? { trustWorktreeId } : {}),
      command: startupPlan.launchCommand,
      ...(startupPlan.env ? { env: startupPlan.env } : {}),
      launchConfig: startupPlan.launchConfig,
      launchAgent: agent,
      ...(startupPlan.sessionOptions ? { launchSessionOptions: startupPlan.sessionOptions } : {}),
      ...(agentArgs !== undefined ? { agentArgsOverride: agentArgs } : {}),
      ...(startupPlan.startupCommandDelivery
        ? { startupCommandDelivery: startupPlan.startupCommandDelivery }
        : {}),
      ...(agent === 'command-code' && hasPrompt && promptDelivery === 'auto-submit'
        ? { initialAgentStatus: { agent, prompt: trimmedPrompt } }
        : {}),
      telemetry: {
        agent_kind: tuiAgentToAgentKind(agent),
        launch_source: launchSource ?? 'tab_bar_quick_launch',
        request_kind: 'new'
      }
    }
  })
  // Safe for native-prefill agents: delivery skips paste when their draft already arrived at launch.
  if (hasPrompt && promptDelivery === 'draft' && pasteDraftAfterLaunch === null) {
    // Native argv prefill skips the paste callback, so seed the chat composer here.
    seedNativeChatLaunchDraftForAgentTab({ tabId: tab.id, agent, text: trimmedPrompt })
  }
  if (pasteDraftAfterLaunch !== null) {
    const deliveryPromise = pasteAgentLaunchPromptOnceReady({
      worktreeId,
      tabId: tab.id,
      agent,
      content: pasteDraftAfterLaunch,
      submit: submitPastedPrompt,
      prompt: trimmedPrompt,
      ...(onPromptDelivered ? { onPromptDelivered } : {}),
      ...(onPromptDeliveryUnconfirmed ? { onPromptDeliveryUnconfirmed } : {})
    })
    promptDeliveryResult = deliveryPromise
    void deliveryPromise.catch((error) =>
      console.error('Prompt delivery failed after launch', error)
    )
  } else if (hasPrompt) {
    onPromptDelivered?.()
  }

  // Reveal Terminal within the launch workspace; otherwise an editor can hide it, while floating launches must leave main selection alone.
  if (activate !== false) {
    store.setActiveTabType('terminal', worktreeId)
  }

  // Persist tab order or terminals-first reconciliation would jump the new tab to index 0.
  persistAgentLaunchTabOrder(worktreeId, tab.id)

  return {
    surface: { kind: 'local-terminal', tabId: tab.id },
    startupPlan,
    pasteDraftAfterLaunch: pasteDraftAfterLaunch !== null,
    ...(promptDeliveryResult ? { promptDeliveryResult } : {})
  }
}
