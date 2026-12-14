import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mergeAgentHookRequestHeaders } from '../../../shared/agent-hook-listener/hook-envelope'
import { writeEndpointFile } from '../../../shared/agent-hook-listener/transport/endpoint-publication'
import { getManagedScript as getCodexScript } from '../../codex/hooks/definitions/codex-hook-script'
import { getManagedScript } from './hook-script'

const TOKEN = 'job-guard-token-a1b2c3d4'
const PANE_KEY = 'tab-1:pane-job-guard'
const JOB_DIR = '/home/u/.claude/jobs/abcd1234'

describe.skipIf(process.platform === 'win32')('Claude hook script under a background job', () => {
  let workDir: string
  let server: Server
  let port: number
  let received: { headers: IncomingHttpHeaders; body: string }[]

  beforeEach(async () => {
    workDir = mkdtempSync(join(tmpdir(), 'orca-job-guard-'))
    received = []
    server = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => {
        received.push({ headers: req.headers, body: Buffer.concat(chunks).toString('utf8') })
        res.writeHead(204).end()
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Expected loopback port')
    }
    port = address.port
  })

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    rmSync(workDir, { recursive: true, force: true })
  })

  function run(
    script: string,
    env: Record<string, string>,
    payload = '{"hook_event_name":"PreToolUse","tool_name":"Bash"}'
  ): Promise<{ code: number | null; stdout: string }> {
    const scriptPath = join(workDir, `hook-${Math.random().toString(36).slice(2)}.sh`)
    writeFileSync(scriptPath, script, { mode: 0o700 })
    return new Promise((resolve) => {
      const child = spawn('/bin/sh', [scriptPath], {
        env: {
          PATH: '/usr/bin:/bin',
          HOME: workDir,
          TMPDIR: workDir,
          ORCA_PANE_KEY: PANE_KEY,
          ORCA_TAB_ID: 'tab-1',
          ORCA_AGENT_LAUNCH_TOKEN: 'launch-token',
          ORCA_WORKTREE_ID: 'wt-1',
          ORCA_AGENT_HOOK_PORT: String(port),
          ORCA_AGENT_HOOK_TOKEN: TOKEN,
          ORCA_AGENT_HOOK_ENV: 'production',
          ORCA_AGENT_HOOK_VERSION: '1',
          ORCA_AGENT_HOOK_TRANSPORT: 'raw-json-v1',
          ...env
        }
      })
      let stdout = ''
      child.stdout.on('data', (data: Buffer) => {
        stdout += data.toString()
      })
      child.stdin.end(payload)
      child.on('close', (code) => resolve({ code, stdout }))
    })
  }

  const claudeScript = (options: Parameters<typeof getManagedScript>[1] = {}): string =>
    getManagedScript('local', { source: 'claude', admitClaudeJobHooks: true, ...options })

  it('posts a job’s hook with the job directory as its marker, asking for no decision', async () => {
    const script = claudeScript({ decidesPreToolUse: true })
    for (const dir of [JOB_DIR, `${JOB_DIR}/`]) {
      received.length = 0
      const result = await run(script, { CLAUDE_JOB_DIR: dir })

      expect(result.code).toBe(0)
      expect(result.stdout.trim()).toBe('{}')
      expect(received).toHaveLength(1)
      const { headers, body } = received[0]!
      expect(headers['x-orca-claude-job']).toBe('abcd1234')
      expect(headers['x-orca-hook-decision']).toBeUndefined()
      expect(String(headers['x-orca-agent-process'] ?? '')).toBe('')
      expect(mergeAgentHookRequestHeaders(JSON.parse(body), headers)).toMatchObject({
        claudeJob: 'abcd1234',
        paneKey: PANE_KEY
      })
    }
  })

  it('names no job outside one, and still asks for decisions there', async () => {
    const result = await run(claudeScript({ decidesPreToolUse: true }), {})

    expect(result.code).toBe(0)
    expect(received).toHaveLength(1)
    expect(received[0]?.headers['x-orca-claude-job']).toBeUndefined()
    expect(received[0]?.headers['x-orca-hook-decision']).toBe('claude-pre-tool-use-v1')
  })

  it('keeps exiting for a directory that is not a job directory', async () => {
    await run(claudeScript(), { CLAUDE_JOB_DIR: '/home/u/.claude/jobs/not-a-job' })
    await run(claudeScript(), { CLAUDE_JOB_DIR: '/home/u/.claude/jobs/ABCD1234' })

    expect(received).toHaveLength(0)
  })

  it('keeps exiting everywhere no listener gates a job’s hooks', async () => {
    const env = { CLAUDE_JOB_DIR: JOB_DIR }
    // SSH and WSL installs, Claude-compatible CLIs, other agents and a script built without the option.
    await run(getManagedScript('posix', { source: 'claude', admitClaudeJobHooks: true }), env)
    await run(getManagedScript('local', { source: 'qoder', admitClaudeJobHooks: true }), env)
    await run(getManagedScript('local', { source: 'claude' }), env)
    await run(getCodexScript('local'), env, '{"hook_event_name":"Stop"}')

    expect(received).toHaveLength(0)
  })

  it('never spools a job’s hook, which a replay could not tell from the pane’s own', async () => {
    const endpointDir = join(workDir, 'orca', 'agent-hooks')
    const endpointFile = join(endpointDir, 'endpoint.env')
    // A port nothing listens on: the post fails and the script falls back to its spool.
    const deadPort = await new Promise<number>((resolve) => {
      const probe = createNetServer()
      probe.listen(0, '127.0.0.1', () => {
        const address = probe.address()
        probe.close(() => resolve(typeof address === 'object' && address ? address.port : 0))
      })
    })
    expect(
      writeEndpointFile(endpointDir, endpointFile, {
        port: deadPort,
        token: TOKEN,
        env: 'production',
        version: '1',
        transport: 'raw-json-v1'
      })
    ).toBe(true)
    const env = { ORCA_AGENT_HOOK_ENDPOINT: endpointFile, ORCA_AGENT_HOOK_PORT: String(deadPort) }
    const spoolFile = join(endpointDir, 'spool', `pane-${PANE_KEY.replace(/[:/]/g, '_')}.jsonl`)
    const payload = '{"hook_event_name":"Stop"}'

    await run(claudeScript(), { ...env, CLAUDE_JOB_DIR: JOB_DIR }, payload)
    expect(existsSync(spoolFile)).toBe(false)

    await run(claudeScript(), env, payload)
    expect(existsSync(spoolFile)).toBe(true)
  })

  it('leaves every script built without the option exactly as it was', () => {
    expect(getManagedScript('local', { source: 'claude' })).not.toContain('X-Orca-Claude-Job')
    expect(getCodexScript('local')).toContain('if [ -n "$CLAUDE_JOB_DIR" ]; then\n  exit 0\nfi')
  })
})
