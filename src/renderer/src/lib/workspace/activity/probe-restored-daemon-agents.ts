import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { isRemoteExecutionHostPtyId } from '#shared/execution-host/remote-execution-host-pty-id'
import {
  GENERIC_PROCESS_NAME_AGENTS,
  recognizeAgentProcess
} from '#shared/agent-status/process/agent-process-recognition'
import { isShellProcess } from '#shared/agent-status/process/shell-process-detection'
import { isTerminalLeafId, makePaneKey } from '#shared/workspace-layout/stable-pane-id'
import type { TerminalTab } from '#shared/workspace-layout/terminal-tab-types'
import { getRepoIdFromWorktreeId } from '#shared/worktree/id'

const PROBE_CONCURRENCY = 6

type ProbeTarget = {
  tabId: string
  paneKey: string
  ptyId: string
  hasKnownAgentHint: boolean
}

export type RestoredDaemonProbeState = {
  repos: readonly { id: string; connectionId?: string | null }[]
  tabsByWorktree: Record<string, readonly Pick<TerminalTab, 'id' | 'ptyId' | 'launchAgent'>[]>
  ptyIdsByTabId: AppState['ptyIdsByTabId']
  terminalLayoutsByTabId: AppState['terminalLayoutsByTabId']
  paneForegroundAgentByPaneKey: AppState['paneForegroundAgentByPaneKey']
  agentStatusByPaneKey: Pick<AppState['agentStatusByPaneKey'], 'get'>
}

export type RestoredDaemonProbeDeps = {
  getState?: () => RestoredDaemonProbeState & Pick<AppState, 'setPaneForegroundAgent'>
  getForegroundProcess?: (ptyId: string) => Promise<string | null>
  confirmForegroundProcess?: (ptyId: string) => Promise<string | null>
}

function collectTargetsForTab(
  tab: Pick<TerminalTab, 'id' | 'ptyId' | 'launchAgent'>,
  state: RestoredDaemonProbeState
): ProbeTarget[] {
  const layout = state.terminalLayoutsByTabId[tab.id]
  const livePtyIds = state.ptyIdsByTabId[tab.id] ?? []
  const entries: { leafId: string; ptyId: string }[] = []
  const leafMap = layout?.ptyIdsByLeafId
  if (leafMap && Object.keys(leafMap).length > 0) {
    for (const [leafId, ptyId] of Object.entries(leafMap)) {
      if (ptyId && isTerminalLeafId(leafId)) {
        entries.push({ leafId, ptyId })
      }
    }
  } else if (layout?.root?.type === 'leaf' && isTerminalLeafId(layout.root.leafId)) {
    const ptyId = livePtyIds[0] ?? tab.ptyId
    if (ptyId) {
      entries.push({ leafId: layout.root.leafId, ptyId })
    }
  }

  const targets: ProbeTarget[] = []
  for (const { leafId, ptyId } of entries) {
    if (isRemoteExecutionHostPtyId(ptyId) || !livePtyIds.includes(ptyId)) {
      continue
    }
    const paneKey = makePaneKey(tab.id, leafId)
    if (state.paneForegroundAgentByPaneKey[paneKey]) {
      continue
    }
    const hasKnownAgentHint =
      Boolean(state.agentStatusByPaneKey.get(paneKey)?.agentType) ||
      (layout?.root?.type === 'leaf' && Boolean(tab.launchAgent))
    targets.push({ tabId: tab.id, paneKey, ptyId, hasKnownAgentHint })
  }
  return targets
}

function collectProbeTargets(state: RestoredDaemonProbeState): ProbeTarget[] {
  const sshRepoIds = new Set(
    state.repos.filter((repo) => Boolean(repo.connectionId)).map((repo) => repo.id)
  )
  const targets: ProbeTarget[] = []
  for (const [worktreeId, tabs] of Object.entries(state.tabsByWorktree)) {
    const repoId = getRepoIdFromWorktreeId(worktreeId)
    if (repoId && sshRepoIds.has(repoId)) {
      continue
    }
    for (const tab of tabs) {
      targets.push(...collectTargetsForTab(tab, state))
    }
  }
  return targets
}

async function readRecognizedForegroundAgent(
  ptyId: string,
  hasKnownAgentHint: boolean,
  deps?: RestoredDaemonProbeDeps
): Promise<ReturnType<typeof recognizeAgentProcess>> {
  const ptyApi = typeof window !== 'undefined' ? window.api?.pty : undefined
  const getForegroundProcess = deps?.getForegroundProcess ?? ptyApi?.getForegroundProcess
  const confirmForegroundProcess =
    deps?.confirmForegroundProcess ?? ptyApi?.confirmForegroundProcess
  if (typeof getForegroundProcess !== 'function') {
    return null
  }
  const initial = await getForegroundProcess(ptyId).catch(() => null)
  let recognized = recognizeAgentProcess(initial)
  // macOS Claude p_comm can be a version string and npm CLIs report node/bun; confirm when non-shell.
  if (
    !recognized &&
    (!initial || !isShellProcess(initial)) &&
    typeof confirmForegroundProcess === 'function'
  ) {
    const confirmed = await confirmForegroundProcess(ptyId).catch(() => null)
    recognized = recognizeAgentProcess(confirmed)
  }
  if (!recognized) {
    return null
  }
  if (GENERIC_PROCESS_NAME_AGENTS.has(recognized.agent) && !hasKnownAgentHint) {
    return null
  }
  return recognized
}

/**
 * Unmounted daemon-backed tabs defer xterm attachment after an app/update restart, so their
 * foreground agent tracker does not run until clicked. Probe their surviving daemon PTYs via
 * process inspection (no attach, no resize) so Activity shows every live agent immediately.
 */
export async function probeRestoredDaemonTerminalAgents(
  state: RestoredDaemonProbeState,
  signal?: AbortSignal,
  deps?: RestoredDaemonProbeDeps
): Promise<void> {
  if (signal?.aborted) {
    return
  }
  const targets = collectProbeTargets(state)
  if (targets.length === 0) {
    return
  }
  const getState = deps?.getState ?? useAppStore.getState
  let cursor = 0
  const worker = async (): Promise<void> => {
    while (!signal?.aborted) {
      const target = targets[cursor++]
      if (!target) {
        return
      }
      const recognized = await readRecognizedForegroundAgent(
        target.ptyId,
        target.hasKnownAgentHint,
        deps
      )
      if (!recognized || signal?.aborted) {
        continue
      }
      const live = getState()
      // Skip if the PTY exited/rebound or a mounted pane already published authoritative foreground state.
      if (
        live.paneForegroundAgentByPaneKey[target.paneKey] ||
        !(live.ptyIdsByTabId[target.tabId] ?? []).includes(target.ptyId)
      ) {
        continue
      }
      live.setPaneForegroundAgent(target.paneKey, {
        agent: recognized.agent,
        agentEvidence: 'process-read',
        shellForeground: false
      })
    }
  }
  const workers = Array.from({ length: Math.min(PROBE_CONCURRENCY, targets.length) }, () =>
    worker()
  )
  await Promise.all(workers)
}
