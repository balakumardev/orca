import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ClaudeSessionContinuationTracker } from '../../../shared/agent-hook-listener/claude-session-continuation'
import type { AgentHookEventPayload } from '../../../shared/agent-hook-listener/listener-event'
import { ClaudeJobContinuationGate } from './claude-job-continuation-gate'

const OLD = '10000000-0000-4000-8000-000000000001'
const NEW = '20000000-0000-4000-8000-000000000002'
const PANE = 'tab-1:11111111-1111-4111-8111-111111111111'

describe('ClaudeJobContinuationGate', () => {
  let dir: string
  let rows: Map<string, AgentHookEventPayload>
  let leadSession: string | undefined
  let gate: ClaudeJobContinuationGate
  /** Runs as the transcript read starts: what a hook landing during the read does to the pane. */
  let duringProofRead: (() => void) | undefined

  const oldRow = (): AgentHookEventPayload => ({
    paneKey: PANE,
    worktreeId: 'wt-1',
    connectionId: null,
    providerSession: { key: 'session_id', id: OLD, transcriptPath: join(dir, `${OLD}.jsonl`) },
    payload: { agentType: 'claude', state: 'done', prompt: '' }
  })

  const hook = (session: string, event: string, extra: Record<string, unknown> = {}) => ({
    paneKey: PANE,
    worktreeId: 'wt-1',
    agentProcess: '{"pid":4242}',
    tmuxPane: '%1 /tmp/tmux',
    claudeJob: session.slice(0, 8),
    payload: { hook_event_name: event, session_id: session, ...extra }
  })

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'orca-job-gate-'))
    await writeFile(
      join(dir, `${OLD}.jsonl`),
      `${JSON.stringify({ type: 'continued-in', sessionId: OLD, continuedInSessionId: NEW })}\n`
    )
    await writeFile(join(dir, `${NEW}.jsonl`), `${JSON.stringify({ sessionId: NEW })}\n`)
    rows = new Map([[PANE, oldRow()]])
    leadSession = OLD
    duringProofRead = undefined
    const tracker = new ClaudeSessionContinuationTracker()
    const resolve = tracker.resolve.bind(tracker)
    tracker.resolve = (...args) => {
      duringProofRead?.()
      return resolve(...args)
    }
    gate = new ClaudeJobContinuationGate({
      tracker,
      rows: () => rows,
      leadSession: () => leadSession,
      epoch: () => 'epoch-1'
    })
  })

  afterEach(() => rm(dir, { recursive: true, force: true }))

  it('settles the hooks of one pane in arrival order and drops none of them', async () => {
    const first = hook(NEW, 'UserPromptSubmit')
    const second = hook(NEW, 'PreToolUse')
    const settled: string[] = []
    const decisions = [first, second].map((body) =>
      gate.gate('claude', body)?.then((dropped) => {
        settled.push(String(body.payload.hook_event_name))
        return dropped
      })
    )

    expect(await Promise.all(decisions)).toEqual([false, false])
    expect(settled).toEqual(['UserPromptSubmit', 'PreToolUse'])
  })

  it('is not voided by another hook updating the pane row while the transcript is read', async () => {
    duringProofRead = () => rows.set(PANE, { ...oldRow(), hostEvidenceObservedAt: 5 })

    expect(await gate.gate('claude', hook(NEW, 'UserPromptSubmit'))).toBe(false)
  })

  it('admits a hook of the fork a presence check rebinds the row to while its proof is read', async () => {
    duringProofRead = () =>
      rows.set(PANE, {
        ...oldRow(),
        providerSession: { key: 'session_id', id: NEW, transcriptPath: join(dir, `${NEW}.jsonl`) }
      })

    expect(await gate.gate('claude', hook(NEW, 'UserPromptSubmit'))).toBe(false)
  })

  it('leaves a fork another pane already reports to that pane', async () => {
    rows.set('tab-2:22222222-2222-4222-8222-222222222222', {
      ...oldRow(),
      paneKey: 'tab-2:22222222-2222-4222-8222-222222222222',
      providerSession: { key: 'session_id', id: NEW, transcriptPath: join(dir, `${NEW}.jsonl`) }
    })

    expect(await gate.gate('claude', hook(NEW, 'UserPromptSubmit'))).toBe(true)
  })

  it('takes the worker process off an admitted hook and nothing else', async () => {
    const body = hook(NEW, 'UserPromptSubmit')

    expect(await gate.gate('claude', body)).toBe(false)

    expect(body).toEqual({
      paneKey: PANE,
      worktreeId: 'wt-1',
      payload: { hook_event_name: 'UserPromptSubmit', session_id: NEW }
    })
  })

  it('leaves the session a continuation replaced to its main-agent events only', async () => {
    expect(await gate.gate('claude', hook(NEW, 'UserPromptSubmit'))).toBe(false)
    rows.set(PANE, {
      ...oldRow(),
      providerSession: { key: 'session_id', id: NEW, transcriptPath: join(dir, `${NEW}.jsonl`) }
    })
    const unmarked = (event: string, extra: Record<string, unknown> = {}) => {
      const { claudeJob: _marker, ...body } = hook(OLD, event, extra)
      return body
    }

    expect(await gate.gate('claude', unmarked('SubagentStop', { agent_id: 'a' }))).toBe(true)
    expect(await gate.gate('claude', unmarked('PostToolUse', { agent_id: 'a' }))).toBe(true)
    expect(await gate.gate('claude', unmarked('UserPromptSubmit'))).toBe(false)
    expect(await gate.gate('claude', unmarked('SessionEnd', { reason: 'prompt_input_exit' }))).toBe(
      false
    )
    // A pane the row has since left no longer fences anything.
    rows.set(PANE, oldRow())
    expect(await gate.gate('claude', unmarked('SubagentStop', { agent_id: 'a' }))).toBe(false)
  })

  it('declines what the pane cannot prove, and ignores what is not a Claude job hook', async () => {
    rows.set(PANE, { ...oldRow(), providerSessionOnly: true })
    expect(await gate.gate('claude', hook(NEW, 'UserPromptSubmit'))).toBe(true)
    rows.set(PANE, { ...oldRow(), payload: { agentType: 'codex', state: 'done', prompt: '' } })
    expect(await gate.gate('claude', hook(NEW, 'UserPromptSubmit'))).toBe(true)
    expect(gate.gate('codex', hook(NEW, 'UserPromptSubmit'))).toBeUndefined()
    const { claudeJob: _marker, ...unmarked } = hook(NEW, 'UserPromptSubmit')
    expect(gate.gate('claude', unmarked)).toBeUndefined()
  })
})
