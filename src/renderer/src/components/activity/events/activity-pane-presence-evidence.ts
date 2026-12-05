import type { PaneForegroundAgentEntry } from '@/store/slices/agent-status/pane-authority/pane-foreground-agent'
import { resolveAgentRowPaneLiveTitle } from '../../dashboard/rows/agent-row-pane-live-title'
import {
  resolveTitleDerivedAgentType,
  resolveTitleDerivedPaneAgent
} from '../../sidebar/workspace-card/activity/title-derived-pane-agent-identity'
import { isAgentStatusFresh } from '../../../../../shared/agent-status/contracts/agent-status-freshness'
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
  isHostMirroredDoneRow
} from './activity-terminal-presence-inputs'

export type PanePresenceInputs = {
  paneKey: string
  tab: TerminalTab
  entry: AgentStatusEntry | undefined
  foreground: PaneForegroundAgentEntry | undefined
  layout: TerminalLayoutSnapshot | undefined
  titles: Record<number, string> | undefined
  livePtyIds: readonly string[]
  now: number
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

/** The host's settled finished turn, when its live PTY still shows an agent; a host without its own foreground read to mirror has only this. */
function hostMirroredSettledAgent(pane: LivePane): AgentType | null {
  const { entry } = pane
  // Freshness is the status rule: a row not restored-unconfirmed and within AGENT_STATUS_STALE_AFTER_MS of local receipt.
  if (
    !entry ||
    !isHostMirroredDoneRow(entry) ||
    entry.paneSleep ||
    !isAgentStatusFresh(entry, pane.now)
  ) {
    return null
  }
  const title = entry.terminalTitle?.trim() ?? ''
  // The host reports a quit agent as its shell title, even while an older launch record lingers.
  if (title && titleShowsNoAgent(title)) {
    return null
  }
  const titleAgent = title ? resolveTitleDerivedAgentType(title, title, entry.agentType) : null
  return entry.launchAttested === true || titleAgent ? (entry.agentType ?? titleAgent) : null
}

// Ordered strongest first; the first source that names an agent wins.
const PRESENCE_EVIDENCE: readonly PresenceEvidence[] = [
  processReadForeground,
  hostMirroredSettledAgent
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
