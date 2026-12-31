import type { ClaudeSessionContinuationTracker } from '../../../shared/agent-hook-listener/claude-session-continuation'
import { isClaudeSessionId } from '../../../shared/agent-hook-listener/claude-job-state'
import { readClaudeJobMarker } from '../../../shared/agent-hook-listener/claude-job-marker'
import { parseAgentHookJson } from '../../../shared/agent-hook-listener/request-body'
import { sameAgentStatusTerminalOwner } from '../../../shared/agent-status/identity/agent-status-terminal-owner'
import type { AgentHookEventPayload } from '../../../shared/agent-hook-listener/listener-event'
import type { AgentHookSource } from '../../../shared/agent-hook-listener/transport/agent-hook-relay'
import { readFirstString } from '../../../shared/agent-hook-listener/interactive-tool'
import { readString } from '../../../shared/agent-hook-listener/tool-input-preview'

const MAX_TRACKED_PANES = 64
const RETIRED_SESSIONS_PER_PANE = 4
const CHILD_LIFECYCLE_EVENTS = new Set(['SubagentStart', 'SubagentStop', 'TeammateIdle'])

type ContinuationMove = { current: string; retired: string[] }

export type ClaudeJobGateDeps = {
  tracker: ClaudeSessionContinuationTracker
  rows: () => ReadonlyMap<string, AgentHookEventPayload>
  /** The session of the pane's newest admitted main-agent turn, which no row names yet. */
  leadSession: (paneKey: string) => string | undefined
  /** Changes whenever the server stops, restarts or toggles status hooks; a read of an older one is void. */
  epoch: () => string
}

/**
 * A Claude session can continue into a daemon job: the pane's TUI stays attached while the job's
 * workers, which carry the pane's ORCA_PANE_KEY, run the conversation. Those workers' hooks are
 * posted with the job marker; so that a worker dispatched from another pane cannot write into this one
 * (#9236) only the pane's own continuation is admitted, proved by the pane's transcript chain.
 * Unmarked hooks never take this path.
 */
export class ClaudeJobContinuationGate {
  private readonly moves = new Map<string, ContinuationMove>()
  /** One decision at a time per pane, so a pane's job hooks keep their arrival order. */
  private readonly tails = new Map<string, Promise<boolean>>()

  constructor(private readonly deps: ClaudeJobGateDeps) {}

  /** undefined: not this gate's concern. Otherwise resolves true when the hook must be answered
   *  and dropped; false when it goes on, a job hook stripped of the worker's process identity. */
  gate(source: AgentHookSource, body: unknown): Promise<boolean> | undefined {
    if (
      source !== 'claude' ||
      typeof body !== 'object' ||
      body === null ||
      !('paneKey' in body) ||
      typeof body.paneKey !== 'string'
    ) {
      return undefined
    }
    const paneKey = body.paneKey.trim()
    const marked = 'claudeJob' in body && body.claudeJob !== undefined && body.claudeJob !== ''
    // Every other hook of a pane no job moved leaves here untouched, before any read or copy.
    if (!paneKey || (!marked && !this.moves.has(paneKey))) {
      return undefined
    }
    const envelope: Record<string, unknown> = Object.fromEntries(Object.entries(body))
    if (!marked) {
      return Promise.resolve(this.isRetiredChildHook(paneKey, envelope))
    }
    const previous = this.tails.get(paneKey) ?? Promise.resolve(true)
    const decision = previous.then(() => this.admit(paneKey, body, envelope))
    this.tails.set(paneKey, decision)
    void decision.finally(() => {
      if (this.tails.get(paneKey) === decision) {
        this.tails.delete(paneKey)
      }
    })
    return decision
  }

  private async admit(
    paneKey: string,
    body: object,
    envelope: Record<string, unknown>
  ): Promise<boolean> {
    try {
      const epoch = this.deps.epoch()
      const current = (): boolean => this.deps.epoch() === epoch
      const sessionId = readHookPayload(envelope)?.session_id
      const marker = readClaudeJobMarker(envelope)
      // The directory is named for the first 8 characters of the job's session id.
      if (!isClaudeSessionId(sessionId) || marker !== sessionId.slice(0, 8).toLowerCase()) {
        return true
      }
      const bound = this.readBoundSession(paneKey, envelope)
      if (!bound) {
        return true
      }
      let proved = bound.id === sessionId
      if (!proved) {
        // A separate read key and an id-based staleness check: an unrelated hook updating the row
        // during the read must not drop the job's first prompt.
        const next = await this.deps.tracker.resolve(
          bound,
          () => current() && this.readBoundSession(paneKey, envelope)?.id === bound.id,
          `claude-job:${paneKey}`
        )
        // A presence check may rebind the row to the fork while this read runs.
        proved =
          next?.id === sessionId
            ? !this.isBoundElsewhere(paneKey, sessionId)
            : this.readBoundSession(paneKey, envelope)?.id === sessionId
      }
      if (!proved || !current()) {
        return true
      }
      this.recordMove(paneKey, bound.id, sessionId)
      // A worker is not the pane's agent: without its process the hook updates status only, so the
      // TUI stays the owner whose exit counts.
      for (const field of ['agentProcess', 'tmuxPane', 'claudeJob']) {
        Reflect.deleteProperty(body, field)
      }
      return false
    } catch {
      return true
    }
  }

  /** The pane's committed row when a hook posted on this host could belong to it. */
  private readLocalHookOwnerRow(
    rows: ReadonlyMap<string, AgentHookEventPayload>,
    paneKey: string,
    worktreeId: string | undefined
  ): AgentHookEventPayload | undefined {
    const row = rows.get(paneKey)
    return row &&
      sameAgentStatusTerminalOwner(
        { connectionId: row.connectionId ?? null, worktreeId: row.worktreeId },
        { connectionId: null, worktreeId }
      )
      ? row
      : undefined
  }

  private readBoundSession(paneKey: string, envelope: Record<string, unknown>) {
    const worktreeId = typeof envelope.worktreeId === 'string' ? envelope.worktreeId.trim() : ''
    const row = this.readLocalHookOwnerRow(this.deps.rows(), paneKey, worktreeId || undefined)
    return row?.payload.agentType === 'claude' && !row.providerSessionOnly && !row.structuredHost
      ? row.providerSession
      : undefined
  }

  private isBoundElsewhere(paneKey: string, sessionId: string): boolean {
    for (const [otherPaneKey, row] of this.deps.rows()) {
      if (otherPaneKey !== paneKey && row.providerSession?.id === sessionId) {
        return true
      }
    }
    return false
  }

  private recordMove(paneKey: string, boundId: string, sessionId: string): void {
    const known = this.moves.get(paneKey)
    const retired = new Set(
      known?.current === boundId || known?.current === sessionId ? known.retired : []
    )
    for (const id of [boundId, this.deps.leadSession(paneKey)]) {
      if (id && id !== sessionId) {
        retired.add(id)
      }
    }
    if (retired.size === 0) {
      return
    }
    this.moves.delete(paneKey)
    this.moves.set(paneKey, {
      current: sessionId,
      retired: [...retired].slice(-RETIRED_SESSIONS_PER_PANE)
    })
    while (this.moves.size > MAX_TRACKED_PANES) {
      const oldest = this.moves.keys().next().value
      if (oldest === undefined) {
        break
      }
      this.moves.delete(oldest)
    }
  }

  /** The old TUI still reports its subagents under the session the job replaced; applying one would
   *  hand the row back to that session. Main-agent events stay: a user can resume it. */
  private isRetiredChildHook(paneKey: string, envelope: Record<string, unknown>): boolean {
    const move = this.moves.get(paneKey)
    const payload = readHookPayload(envelope)
    if (!move || !payload || this.readBoundSession(paneKey, envelope)?.id !== move.current) {
      return false
    }
    const sessionId = readString(payload, 'session_id')
    const isChild =
      readFirstString(payload, ['agent_id', 'agentId']) !== undefined ||
      CHILD_LIFECYCLE_EVENTS.has(String(payload.hook_event_name))
    return isChild && sessionId !== undefined && move.retired.includes(sessionId)
  }
}

function readHookPayload(envelope: Record<string, unknown>): Record<string, unknown> | undefined {
  let payload = envelope.payload
  if (typeof payload === 'string') {
    try {
      payload = parseAgentHookJson(payload)
    } catch {
      return undefined
    }
  }
  return typeof payload === 'object' && payload !== null && !Array.isArray(payload)
    ? Object.fromEntries(Object.entries(payload))
    : undefined
}
