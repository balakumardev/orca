import type { PaneForegroundAgentEntry } from '@/store/slices/agent-status/pane-authority/pane-foreground-agent'
import { resolveAgentRowPaneLiveTitle } from '../../dashboard/rows/agent-row-pane-live-title'
import { resolveTitleDerivedPaneAgent } from '../../sidebar/workspace-card/activity/title-derived-pane-agent-identity'
import type {
  AgentStatusEntry,
  AgentType
} from '../../../../../shared/agent-status/contracts/agent-status-types'
import { titleShowsNoAgent } from '../../../../../shared/agent-status/process/shell-process-detection'
import { formatAgentTypeLabel } from '../../../../../shared/agent-status/presentation/agent-type-label'
import { parsePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import type {
  TerminalLayoutSnapshot,
  TerminalTab
} from '../../../../../shared/workspace-layout/terminal-tab-types'
import {
  isAgentProcessForeground,
  isSettledAgentRow,
  remoteRuntimePtyOfLeaf
} from './activity-terminal-presence-inputs'

export type PanePresenceInputs = {
  paneKey: string
  tab: TerminalTab
  entry: AgentStatusEntry | undefined
  foreground: PaneForegroundAgentEntry | undefined
  layout: TerminalLayoutSnapshot | undefined
  titles: Record<number, string> | undefined
  livePtyIds: readonly string[]
}

type LivePane = PanePresenceInputs & { leafId: string }

/** An agent this pane's evidence names, or null when the source has none. */
type PresenceEvidence = (pane: LivePane) => AgentType | null

/** This client's own process read of the pane; a sibling's live shell and a remembered launch cannot establish it. */
function processReadForeground(pane: LivePane): AgentType | null {
  const { foreground, layout } = pane
  if (!isAgentProcessForeground(foreground)) {
    return null
  }
  const paneTitle = resolveAgentRowPaneLiveTitle(layout, pane.titles, pane.leafId, undefined)
  // An unknown split title must not borrow a sibling's shell title and retire confirmed presence.
  const title =
    paneTitle === null
      ? (pane.entry?.terminalTitle ?? formatAgentTypeLabel(foreground.agent))
      : (paneTitle ?? pane.tab.title)
  return resolveTitleDerivedPaneAgent({
    title,
    defaultTitle: paneTitle === null ? undefined : pane.tab.defaultTitle,
    titleShowsActivity: false,
    titleAgentType: null,
    launchAgentType:
      pane.entry?.agentType ??
      (layout?.root?.type === 'leaf' ? (pane.tab.launchAgent ?? null) : null),
    foreground
  })
}

const showsPlainShell = (title: string | null | undefined): boolean =>
  !!title && titleShowsNoAgent(title)

/**
 * A settled finished turn on a pane bound to a paired remote server's live PTY. This client's process read
 * never sees that PTY, and the host (stock, not ours to change) publishes no "agent still runs" bit, so the
 * pane's structure stands in: whoever last wrote the row, an agent that quit leaves its shell title.
 */
function remoteRuntimeSettledAgent(pane: LivePane): AgentType | null {
  const { entry, layout, leafId } = pane
  // The gate in resolvePanePresenceAgent already proved this binding live on this client.
  if (!entry || !isSettledAgentRow(entry) || !remoteRuntimePtyOfLeaf(layout, leafId)) {
    return null
  }
  const paneTitle = resolveAgentRowPaneLiveTitle(layout, pane.titles, leafId, undefined)
  // The pane's own live title, as the tab's title for an unsplit pane; an unattributable split title says nothing.
  const liveTitle = paneTitle === undefined ? pane.tab.title : paneTitle
  return showsPlainShell(entry.terminalTitle) || showsPlainShell(liveTitle)
    ? null
    : (entry.agentType ?? null)
}

// Ordered strongest first; the first source that names an agent wins.
const PRESENCE_EVIDENCE: readonly PresenceEvidence[] = [
  processReadForeground,
  remoteRuntimeSettledAgent
]

function paneHasLivePty(pane: PanePresenceInputs, leafId: string): boolean {
  const { layout } = pane
  const ptyId = layout?.ptyIdsByLeafId?.[leafId]
  return ptyId
    ? pane.livePtyIds.includes(ptyId)
    : layout?.root?.type === 'leaf' && layout.root.leafId === leafId && pane.livePtyIds.length > 0
}

/** The agent a terminal pane's evidence says is still running there, or null; every source needs the pane's own live PTY. */
export function resolvePanePresenceAgent(inputs: PanePresenceInputs): AgentType | null {
  const parsed = parsePaneKey(inputs.paneKey)
  if (!parsed || !paneHasLivePty(inputs, parsed.leafId)) {
    return null
  }
  const pane = { ...inputs, leafId: parsed.leafId }
  for (const evidence of PRESENCE_EVIDENCE) {
    const agent = evidence(pane)
    if (agent) {
      return agent
    }
  }
  return null
}
