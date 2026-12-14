import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { readAgentProcess } from '../../../../../../shared/agent-status/process/agent-process-presence-probe'
import { AgentHookServer } from '../../../agent-hook-server'
import { buildBody, GOOD_PANE, PANE, postHookEvent, type Body } from '../../server.test-fixtures'

vi.mock('../../../../../telemetry/client', () => ({ track: vi.fn() }))
vi.mock('../../../../../telemetry/cohort-classifier', () => ({ getCohortAtEmit: () => ({}) }))

const OLD = '10000000-0000-4000-8000-000000000001'
const NEW = '20000000-0000-4000-8000-000000000002'
const OTHER = '30000000-0000-4000-8000-000000000003'
const PROMPT_OLD = 'a0000000-0000-4000-8000-000000000001'
const PROMPT_JOB = 'a0000000-0000-4000-8000-000000000002'

type JobBody = Body & { claudeJob?: string }

describe.skipIf(process.platform === 'win32')(
  'a Claude session continued into a background job',
  () => {
    let root: string
    let projects: string
    let server: AgentHookServer
    let worker: ChildProcess
    let tuiProcess: string
    let workerProcess: string

    async function liveIdentity(pid: number): Promise<string> {
      const observed = await readAgentProcess(pid)
      if (observed.verdict !== 'live') {
        throw new Error(`process ${pid} is not readable`)
      }
      return JSON.stringify({ pid, platform: process.platform, startTime: observed.startTime })
    }

    beforeAll(async () => {
      worker = spawn('sleep', ['300'], { stdio: 'ignore' })
      tuiProcess = await liveIdentity(process.pid)
      workerProcess = await liveIdentity(worker.pid ?? 0)
    })

    afterAll(() => {
      worker.kill()
    })

    beforeEach(async () => {
      root = mkdtempSync(join(tmpdir(), 'orca-claude-job-'))
      projects = join(root, 'claude', 'projects', '-work-repo')
      mkdirSync(projects, { recursive: true })
      const write = (id: string, lines: Record<string, unknown>[]) =>
        writeFileSync(
          join(projects, `${id}.jsonl`),
          lines.map((line) => `${JSON.stringify(line)}\n`).join('')
        )
      write(OLD, [
        { type: 'user', sessionId: OLD, message: { role: 'user', content: 'start' } },
        { type: 'continued-in', sessionId: OLD, continuedInSessionId: NEW }
      ])
      write(NEW, [{ type: 'system', sessionId: NEW }])
      write(OTHER, [{ type: 'system', sessionId: OTHER }])
      server = new AgentHookServer()
      await server.start({ env: 'production', userDataPath: join(root, 'orca') })
    })

    afterEach(() => {
      server.stop()
      rmSync(root, { recursive: true, force: true })
    })

    const transcript = (id: string): string => join(projects, `${id}.jsonl`)

    async function post(body: JobBody): Promise<void> {
      expect((await postHookEvent(server, body)).status).toBe(204)
    }

    /** The pane's own TUI: process identity and the session it started. */
    const tui = (payload: Record<string, unknown>): Promise<void> =>
      post(
        buildBody(
          { session_id: OLD, transcript_path: transcript(OLD), ...payload },
          { agentProcess: tuiProcess }
        )
      )

    /** A job worker: another process, carrying the marker its script derives from CLAUDE_JOB_DIR. */
    const job = (
      payload: Record<string, unknown>,
      options: { session?: string; marker?: string | null; process?: string } = {}
    ): Promise<void> => {
      const session = options.session ?? NEW
      const body: JobBody = buildBody(
        { session_id: session, transcript_path: transcript(session), ...payload },
        { agentProcess: options.process ?? workerProcess }
      )
      if (options.marker !== null) {
        body.claudeJob = options.marker ?? session.slice(0, 8)
      }
      return post(body)
    }

    const rawRow = () => server._getStateForTests().lastStatusByPaneKey.get(PANE)
    const row = () => server.getStatusSnapshot().find((entry) => entry.paneKey === PANE)

    /** The pane's TUI finished its turn, so the row is done and bound to the old session. */
    async function establishIdleTui(): Promise<void> {
      await tui({ hook_event_name: 'UserPromptSubmit', prompt: 'old task', prompt_id: PROMPT_OLD })
      await tui({ hook_event_name: 'Stop', last_assistant_message: 'ok', prompt_id: PROMPT_OLD })
      expect(row()).toMatchObject({ state: 'done', providerSession: { id: OLD } })
    }

    it('shows the pane working under the job session, then done, with the TUI still the owner', async () => {
      await establishIdleTui()
      const owner = rawRow()?.agentPresence

      await job({ hook_event_name: 'UserPromptSubmit', prompt: 'job turn', prompt_id: PROMPT_JOB })
      expect(row()).toMatchObject({
        state: 'working',
        prompt: 'job turn',
        providerSession: { id: NEW, transcriptPath: transcript(NEW) }
      })
      // The worker is never the pane's agent: the TUI's exit stays the pane's exit evidence.
      expect(rawRow()?.agentPresence).toEqual(owner)
      expect(rawRow()?.agentPresence?.process).toEqual(JSON.parse(tuiProcess))
      const state = server._getStateForTests()
      expect(state.claudeSessionOwnerByPaneKey.get(PANE)).toBe(NEW)
      expect(state.claudePromptTurnsByPaneKey.get(PANE)?.sessionId).toBe(NEW)

      await job({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } })
      expect(row()).toMatchObject({ state: 'working', providerSession: { id: NEW } })
      await job({ hook_event_name: 'Stop', last_assistant_message: 'ok', prompt_id: PROMPT_JOB })
      expect(row()).toMatchObject({ state: 'done', providerSession: { id: NEW } })
      expect(rawRow()?.agentPresence).toEqual(owner)
    })

    it('admits a job hook although the host reads its worker as nested under the pane’s agent', async () => {
      server.setHookRootEvidenceReader(async (request) =>
        request.process.pid === process.pid
          ? { verdict: 'root', binding: 'inc-1' }
          : { verdict: 'nested' }
      )
      await establishIdleTui()

      await job(
        { hook_event_name: 'UserPromptSubmit', prompt: 'job turn', prompt_id: PROMPT_JOB },
        { marker: null }
      )
      expect(row()?.state).toBe('done')

      await job({ hook_event_name: 'UserPromptSubmit', prompt: 'job turn', prompt_id: PROMPT_JOB })
      expect(row()).toMatchObject({ state: 'working', providerSession: { id: NEW } })
      expect(rawRow()?.agentPresence?.process).toEqual(JSON.parse(tuiProcess))
    })

    it('does not read a finishing worker’s SessionEnd as the pane’s agent exiting', async () => {
      await establishIdleTui()
      await job({ hook_event_name: 'UserPromptSubmit', prompt: 'job turn', prompt_id: PROMPT_JOB })

      await job({ hook_event_name: 'SessionEnd', reason: 'other' })

      expect(rawRow()?.agentPresence?.ended).toBeUndefined()
      expect(rawRow()?.agentPresence?.process).toEqual(JSON.parse(tuiProcess))
    })

    it('admits the first job prompt after a presence check already rebound the row to the fork', async () => {
      await establishIdleTui()
      await server.checkAgentPresence(PANE)
      expect(row()).toMatchObject({ state: 'done', providerSession: { id: NEW } })

      await job({ hook_event_name: 'UserPromptSubmit', prompt: 'job turn', prompt_id: PROMPT_JOB })
      expect(row()).toMatchObject({ state: 'working', providerSession: { id: NEW } })
    })

    it('does not let the old TUI hand the row back to the session the job replaced', async () => {
      await establishIdleTui()
      await job({ hook_event_name: 'UserPromptSubmit', prompt: 'job turn', prompt_id: PROMPT_JOB })
      const before = rawRow()

      await tui({ hook_event_name: 'SubagentStop', agent_id: 'child-1', agent_type: 'Explore' })

      expect(rawRow()).toBe(before)
      expect(row()).toMatchObject({ state: 'working', providerSession: { id: NEW } })
      const state = server._getStateForTests()
      expect(state.claudeSessionOwnerByPaneKey.get(PANE)).toBe(NEW)
      expect(state.claudePromptTurnsByPaneKey.get(PANE)?.sessionId).toBe(NEW)
      expect(rawRow()?.agentPresence?.ended).toBeUndefined()
    })

    it('still takes the old TUI’s own quit, so its exit stays visible', async () => {
      await establishIdleTui()
      await job({ hook_event_name: 'UserPromptSubmit', prompt: 'job turn', prompt_id: PROMPT_JOB })

      await tui({ hook_event_name: 'SessionEnd', reason: 'prompt_input_exit' })

      expect(rawRow()?.agentPresence?.ended).toBe(true)
    })

    it('drops a job hook of an unrelated session on the pane key (#9236)', async () => {
      await establishIdleTui()
      const before = rawRow()

      await job({ hook_event_name: 'UserPromptSubmit', prompt: 'foreign' }, { session: OTHER })

      expect(rawRow()).toBe(before)
      expect(row()).toMatchObject({ state: 'done', providerSession: { id: OLD } })
    })

    it('drops a job hook whose marker does not name its session', async () => {
      await establishIdleTui()
      const before = rawRow()

      await job({ hook_event_name: 'UserPromptSubmit', prompt: 'x' }, { marker: 'deadbeef' })
      await job({ hook_event_name: 'UserPromptSubmit', prompt: 'x' }, { marker: OLD.slice(0, 8) })

      expect(rawRow()).toBe(before)
      expect(row()).toMatchObject({ state: 'done', providerSession: { id: OLD } })
    })

    it('drops a job hook for a pane that has no Claude row', async () => {
      const body: JobBody = buildBody(
        { hook_event_name: 'UserPromptSubmit', session_id: NEW, prompt: 'x' },
        { paneKey: GOOD_PANE, tabId: 'tab-good', agentProcess: workerProcess }
      )
      body.claudeJob = NEW.slice(0, 8)
      await post(body)
      expect(server.getStatusSnapshot().find((entry) => entry.paneKey === GOOD_PANE)).toBe(
        undefined
      )
    })

    it('treats the same worker hook without the marker as today: another process cannot speak for the pane', async () => {
      await establishIdleTui()

      await job(
        { hook_event_name: 'UserPromptSubmit', prompt: 'job turn', prompt_id: PROMPT_JOB },
        { marker: null }
      )

      expect(row()?.state).toBe('done')
      expect(rawRow()?.agentPresence?.process).toEqual(JSON.parse(tuiProcess))
    })

    it('keeps the job hooks of one pane in order while the transcript proof is read', async () => {
      await establishIdleTui()
      const sent = [
        job({ hook_event_name: 'UserPromptSubmit', prompt: 'job turn', prompt_id: PROMPT_JOB }),
        tui({ hook_event_name: 'SubagentStop', agent_id: 'child-1' })
      ]
      await Promise.all(sent)
      await job({ hook_event_name: 'Stop', last_assistant_message: 'ok', prompt_id: PROMPT_JOB })

      expect(row()).toMatchObject({
        state: 'done',
        prompt: 'job turn',
        providerSession: { id: NEW }
      })
    })
  }
)
