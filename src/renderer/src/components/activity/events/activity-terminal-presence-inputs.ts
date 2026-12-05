import { shallow } from 'zustand/shallow'
import type { PaneForegroundAgentEntry } from '@/store/slices/agent-status/pane-authority/pane-foreground-agent'
import type { AppState } from '@/store/types'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import type { RuntimeEnvironmentStatus } from '../../../../../shared/remote-runtime/host-status/runtime-host-status'
import { runtimeHostContactForEntry } from '../../../../../shared/remote-runtime/host-status/runtime-host-contact'
import {
  isRemoteRuntimePtyId,
  parseRemoteRuntimePtyId
} from '../../../../../shared/remote-runtime/remote-runtime-pty-id'
import { parsePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import type { TerminalLayoutSnapshot } from '../../../../../shared/workspace-layout/terminal-tab-types'

/** What terminal presence reads, kept to panes whose foreground process names an agent or that run on a paired remote server with a settled finished turn, so unrelated title and layout writes leave it untouched. */
export type ActivityTerminalPresenceInputs = {
  paneForegroundAgentByPaneKey: Readonly<AppState['paneForegroundAgentByPaneKey']>
  terminalLayoutsByTabId: Readonly<AppState['terminalLayoutsByTabId']>
  runtimePaneTitlesByTabId: Readonly<AppState['runtimePaneTitlesByTabId']>
}

export type ActivityTerminalPresenceSource = Pick<
  AppState,
  | 'paneForegroundAgentByPaneKey'
  | 'terminalLayoutsByTabId'
  | 'runtimePaneTitlesByTabId'
  | 'agentStatusByPaneKey'
  | 'runtimeStatusByEnvironmentId'
>

function emptyTerminalPresence(): ActivityTerminalPresenceInputs {
  const paneForegroundAgentByPaneKey = {}
  const terminalLayoutsByTabId = {}
  const runtimePaneTitlesByTabId = {}
  return { paneForegroundAgentByPaneKey, terminalLayoutsByTabId, runtimePaneTitlesByTabId }
}

export const NO_TERMINAL_PRESENCE = emptyTerminalPresence()

/** A launch record or a surviving shell cannot establish that an agent process is running. */
export function isAgentProcessForeground(
  entry: PaneForegroundAgentEntry | undefined
): entry is PaneForegroundAgentEntry & { agent: NonNullable<PaneForegroundAgentEntry['agent']> } {
  return entry?.agentEvidence === 'process-read' && Boolean(entry.agent) && !entry.shellForeground
}

/** A finished turn whose agent may still wait there; whether it quit is read from the pane's title. */
export function isSettledAgentRow(entry: AgentStatusEntry): boolean {
  return (
    entry.state === 'done' &&
    entry.agentType !== undefined &&
    !entry.paneSleep &&
    // A host that restarted keeps the row's identity but cannot say its agent still runs.
    entry.restoredUnconfirmed !== true
  )
}

/** The PTY a layout binds `leafId` to, when a paired remote server owns it: this client's process read never sees it. */
export function remoteRuntimePtyOfLeaf(
  layout: TerminalLayoutSnapshot | undefined,
  leafId: string
): string | null {
  const ptyId = layout?.ptyIdsByLeafId?.[leafId]
  return ptyId && isRemoteRuntimePtyId(ptyId) ? ptyId : null
}

/** A host that refused or retired this client, or whose transport is down, cannot vouch for an agent it published; a probe in flight or a reconnect still can. */
function isHostContactLost(entry: RuntimeEnvironmentStatus | undefined): boolean {
  const contact = runtimeHostContactForEntry(entry)
  return (
    contact.verdict === 'refused' ||
    contact.verdict === 'retired' ||
    (contact.verdict === 'unverifiable' && contact.reason === 'transport-down')
  )
}

type ConfirmedPane = { paneKey: string; entry: PaneForegroundAgentEntry; tabId: string | null }

// Title and layout writes are far likelier than foreground changes, so the confirmed panes are found once per foreground map.
let confirmed: {
  source: ActivityTerminalPresenceSource['paneForegroundAgentByPaneKey']
  panes: ConfirmedPane[]
} | null = null
let remoteSettled: {
  statuses: ActivityTerminalPresenceSource['agentStatusByPaneKey']
  layouts: ActivityTerminalPresenceSource['terminalLayoutsByTabId']
  hosts: ActivityTerminalPresenceSource['runtimeStatusByEnvironmentId']
  tabIds: string[]
} | null = null
let last: (ActivityTerminalPresenceSource & { result: ActivityTerminalPresenceInputs }) | null =
  null

function confirmedPanes(
  source: ActivityTerminalPresenceSource['paneForegroundAgentByPaneKey']
): ConfirmedPane[] {
  if (confirmed?.source !== source) {
    confirmed = {
      source,
      panes: Object.entries(source)
        .filter(([, entry]) => isAgentProcessForeground(entry))
        .map(([paneKey, entry]) => ({
          paneKey,
          entry,
          tabId: parsePaneKey(paneKey)?.tabId ?? null
        }))
    }
  }
  return confirmed.panes
}

// Status writes outnumber foreground changes too, so the tabs are found once per status, layout and host status map.
function remoteSettledTabIds(source: ActivityTerminalPresenceSource): string[] {
  const { agentStatusByPaneKey: statuses, terminalLayoutsByTabId: layouts } = source
  const hosts = source.runtimeStatusByEnvironmentId
  if (
    remoteSettled?.statuses === statuses &&
    remoteSettled.layouts === layouts &&
    remoteSettled.hosts === hosts
  ) {
    return remoteSettled.tabIds
  }
  const tabIds = new Set<string>()
  for (const [paneKey, entry] of statuses) {
    const pane = isSettledAgentRow(entry) ? parsePaneKey(paneKey) : null
    if (!pane || !Object.hasOwn(layouts, pane.tabId)) {
      continue
    }
    const ptyId = remoteRuntimePtyOfLeaf(layouts[pane.tabId], pane.leafId)
    const hostId = ptyId ? parseRemoteRuntimePtyId(ptyId)?.environmentId : null
    if (ptyId && !(hostId && isHostContactLost(hosts.get(hostId)))) {
      tabIds.add(pane.tabId)
    }
  }
  remoteSettled = { statuses, layouts, hosts, tabIds: [...tabIds] }
  return remoteSettled.tabIds
}

function keepIfSame<T extends object>(previous: T, next: T): T {
  return shallow(previous, next) ? previous : next
}

/** Presence inputs for `state`; the identity holds until a process-confirmed or remote-settled pane or its own tab's layout or titles change. */
export function selectActivityTerminalPresenceInputs(
  state: ActivityTerminalPresenceSource
): ActivityTerminalPresenceInputs {
  if (
    last?.paneForegroundAgentByPaneKey === state.paneForegroundAgentByPaneKey &&
    last.terminalLayoutsByTabId === state.terminalLayoutsByTabId &&
    last.runtimePaneTitlesByTabId === state.runtimePaneTitlesByTabId &&
    last.agentStatusByPaneKey === state.agentStatusByPaneKey &&
    last.runtimeStatusByEnvironmentId === state.runtimeStatusByEnvironmentId
  ) {
    return last.result
  }
  const foreground: Record<string, PaneForegroundAgentEntry> = {}
  const layouts: Record<string, AppState['terminalLayoutsByTabId'][string]> = {}
  const titles: Record<string, AppState['runtimePaneTitlesByTabId'][string]> = {}
  for (const { paneKey, entry, tabId } of confirmedPanes(state.paneForegroundAgentByPaneKey)) {
    foreground[paneKey] = entry
    if (tabId !== null && Object.hasOwn(state.terminalLayoutsByTabId, tabId)) {
      layouts[tabId] = state.terminalLayoutsByTabId[tabId]
    }
    if (tabId !== null && Object.hasOwn(state.runtimePaneTitlesByTabId, tabId)) {
      titles[tabId] = state.runtimePaneTitlesByTabId[tabId]
    }
  }
  // A remote pane's PTY binding is read from its tab's layout and its shell-or-agent title from the tab's titles.
  for (const tabId of remoteSettledTabIds(state)) {
    layouts[tabId] = state.terminalLayoutsByTabId[tabId]
    if (Object.hasOwn(state.runtimePaneTitlesByTabId, tabId)) {
      titles[tabId] = state.runtimePaneTitlesByTabId[tabId]
    }
  }
  const previous = last?.result ?? NO_TERMINAL_PRESENCE
  const terminalLayoutsByTabId = keepIfSame(previous.terminalLayoutsByTabId, layouts)
  const next = {
    paneForegroundAgentByPaneKey: keepIfSame(previous.paneForegroundAgentByPaneKey, foreground),
    terminalLayoutsByTabId,
    runtimePaneTitlesByTabId: keepIfSame(previous.runtimePaneTitlesByTabId, titles)
  }
  last = {
    paneForegroundAgentByPaneKey: state.paneForegroundAgentByPaneKey,
    terminalLayoutsByTabId: state.terminalLayoutsByTabId,
    runtimePaneTitlesByTabId: state.runtimePaneTitlesByTabId,
    agentStatusByPaneKey: state.agentStatusByPaneKey,
    runtimeStatusByEnvironmentId: state.runtimeStatusByEnvironmentId,
    result: shallow(previous, next) ? previous : next
  }
  return last.result
}
