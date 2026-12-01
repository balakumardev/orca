import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getOpenCodePluginSource } from '../opencode/status-hooks/plugin-source/status-plugin-module-source'
import { fakeTui, type BusEvent } from '../opencode/status-hooks/opencode-tui-session-fixture'

type Post = { payload?: { hook_event_name?: string; sessionID?: string; [key: string]: unknown } }
type PluginModule = {
  default?: { setup?: (ctx: unknown) => Promise<(() => Promise<void>) | undefined> }
}

const PANE_KEY = 'tabA:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const SESSION = 'ses_f161fd85fffeieT0zYt80ZKorS'
const OTHER_SESSION = 'ses_f161fcd7affeffV0OOrMCrTxtQ'
const CHILD_SESSION = 'ses_f161fce11ffeKq3sUbagentXyz'
const NEXT_SESSION = 'ses_f161fd02bffeNw8tYnewsession'
const ENV_KEYS = [
  'ORCA_PANE_KEY',
  'ORCA_OPENCODE_AGENT',
  'ORCA_AGENT_HOOK_ENDPOINT',
  'ORCA_AGENT_HOOK_PORT',
  'ORCA_AGENT_HOOK_TOKEN'
] as const

const turnStart = (sessionID: string): BusEvent[] => [
  { type: 'session.created', data: { sessionID, location: { directory: '/proj' } } },
  { type: 'session.execution.started', data: { sessionID } }
]
const turnEnd = (sessionID: string): BusEvent => ({
  type: 'session.execution.succeeded',
  data: { sessionID }
})
const shellStarted = (id: string, sessionID: string, command: string): BusEvent => ({
  type: 'shell.created',
  data: { info: { id, command, metadata: { sessionID } } }
})
const shellExited = (id: string): BusEvent => ({
  type: 'shell.exited',
  data: { id, exit: 0, status: 'exited' }
})

describe('OpenCode 2 TUI reporter: background shells keep a finished turn live', () => {
  let tempDir: string
  let savedFetch: typeof globalThis.fetch
  let savedEnv: Record<string, string | undefined>
  let posts: Post[]
  let cleanup: (() => Promise<void>) | undefined

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'orca-opencode-background-shell-'))
    savedFetch = globalThis.fetch
    savedEnv = {}
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key]
    }
    process.env.ORCA_PANE_KEY = PANE_KEY
    process.env.ORCA_OPENCODE_AGENT = 'opencode'
    delete process.env.ORCA_AGENT_HOOK_ENDPOINT
    process.env.ORCA_AGENT_HOOK_PORT = '59999'
    process.env.ORCA_AGENT_HOOK_TOKEN = 'test-token'
    posts = []
    globalThis.fetch = vi.fn(async (_input, init) => {
      const body: Post = JSON.parse(String(init?.body))
      // The sessionless start boundary of a fresh TUI is not about any session.
      if (body.payload?.hook_event_name !== 'SessionStart' || body.payload.sessionID) {
        posts.push(body)
      }
      return new Response('{}', { status: 200 })
    })
  })

  afterEach(async () => {
    await cleanup?.()
    cleanup = undefined
    vi.useRealTimers()
    globalThis.fetch = savedFetch
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = savedEnv[key]
      }
    }
    rmSync(tempDir, { recursive: true, force: true })
  })

  async function startReporter(): Promise<ReturnType<typeof fakeTui>> {
    // A fresh file bypasses ESM caching, like a separate TUI process.
    const pluginPath = join(
      tempDir,
      `orca-opencode-status-${Math.random().toString(36).slice(2)}.mjs`
    )
    writeFileSync(pluginPath, getOpenCodePluginSource())
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the generated module's default export is exercised below and fails the test if absent.
    const plugin = (await import(pathToFileURL(pluginPath).href)) as PluginModule
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
    })
    const tui = fakeTui()
    cleanup = await plugin.default?.setup?.(tui.ctx)
    return tui
  }

  const settle = async (ms = 300): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ms)
  }
  const pump = async (tui: ReturnType<typeof fakeTui>, events: BusEvent[]): Promise<void> => {
    for (const event of events) {
      tui.emit(event)
      await settle(20)
    }
  }
  const hookNames = (): (string | undefined)[] => posts.map((post) => post.payload?.hook_event_name)

  it('reports monitoring, not Idle, while its shell runs, and Idle once the shell exits', async () => {
    const tui = await startReporter()
    tui.navigate(SESSION)
    await pump(tui, [
      ...turnStart(SESSION),
      shellStarted('shl_1', SESSION, 'tail -f deploy.log'),
      turnEnd(SESSION)
    ])
    await settle()

    expect(hookNames()).not.toContain('SessionIdle')
    expect(posts.at(-1)?.payload).toMatchObject({
      hook_event_name: 'SessionBusy',
      sessionID: SESSION,
      root_state: 'done',
      background_commands: ['tail -f deploy.log']
    })

    await pump(tui, [shellExited('shl_1')])
    await settle()

    expect(posts.at(-1)?.payload).toMatchObject({ hook_event_name: 'SessionIdle' })
  })

  it('restates a long hold before Orca decays a working row after 30 silent minutes', async () => {
    const tui = await startReporter()
    tui.navigate(SESSION)
    await pump(tui, [
      ...turnStart(SESSION),
      shellStarted('shl_4', SESSION, 'tail -f deploy.log'),
      turnEnd(SESSION)
    ])
    await settle()
    const postsWhenHeld = posts.length

    await settle(20 * 60 * 1000)

    expect(posts.length).toBeGreaterThan(postsWhenHeld)
    expect(posts.at(-1)?.payload).toMatchObject({
      hook_event_name: 'SessionBusy',
      root_state: 'done',
      background_commands: ['tail -f deploy.log']
    })
  })

  it('keeps naming the session the pane last ran when an older session still has a shell', async () => {
    const tui = await startReporter()
    tui.navigate(SESSION)
    await pump(tui, [
      ...turnStart(SESSION),
      shellStarted('shl_5', SESSION, 'npm run dev'),
      turnEnd(SESSION)
    ])
    tui.navigate(NEXT_SESSION)
    await pump(tui, [...turnStart(NEXT_SESSION), turnEnd(NEXT_SESSION)])
    await settle()

    expect(posts.at(-1)?.payload).toMatchObject({
      hook_event_name: 'SessionBusy',
      sessionID: NEXT_SESSION,
      root_state: 'done',
      background_commands: ['npm run dev']
    })
  })

  it('stays plain Busy while a subagent still runs, and monitors once only the shell is left', async () => {
    const tui = await startReporter()
    tui.navigate(SESSION)
    await pump(tui, [
      ...turnStart(SESSION),
      { type: 'session.created', data: { sessionID: CHILD_SESSION, parentID: SESSION } },
      { type: 'session.execution.started', data: { sessionID: CHILD_SESSION } },
      shellStarted('shl_6', SESSION, 'npm run dev'),
      turnEnd(SESSION)
    ])
    await settle()

    expect(posts.at(-1)?.payload).toMatchObject({ hook_event_name: 'SessionBusy' })
    expect(posts.at(-1)?.payload?.background_commands).toBeUndefined()

    await pump(tui, [turnEnd(CHILD_SESSION)])
    await settle()

    expect(posts.at(-1)?.payload).toMatchObject({ background_commands: ['npm run dev'] })
  })

  it('holds the pane for a shell that one of its subagents started', async () => {
    const tui = await startReporter()
    tui.navigate(SESSION)
    await pump(tui, [
      ...turnStart(SESSION),
      { type: 'session.created', data: { sessionID: CHILD_SESSION, parentID: SESSION } },
      shellStarted('shl_2', CHILD_SESSION, 'npm run dev'),
      turnEnd(SESSION)
    ])
    await settle()

    expect(posts.at(-1)?.payload).toMatchObject({
      hook_event_name: 'SessionBusy',
      root_state: 'done',
      background_commands: ['npm run dev']
    })
  })

  it('stops holding after a reconnect, since an exit missed meanwhile would pin the row', async () => {
    const tui = await startReporter()
    tui.navigate(SESSION)
    await pump(tui, [
      ...turnStart(SESSION),
      shellStarted('shl_3', SESSION, 'tail -f deploy.log'),
      turnEnd(SESSION)
    ])
    await settle()
    expect(posts.at(-1)?.payload).toMatchObject({ hook_event_name: 'SessionBusy' })

    await pump(tui, [{ type: 'server.connected', data: {} }])
    await settle()

    expect(posts.at(-1)?.payload).toMatchObject({ hook_event_name: 'SessionIdle' })
  })

  it('ignores a shell that belongs to another session', async () => {
    const tui = await startReporter()
    tui.navigate(SESSION)
    await pump(tui, [
      ...turnStart(SESSION),
      shellStarted('shl_9', OTHER_SESSION, 'npm run dev'),
      turnEnd(SESSION)
    ])
    await settle()

    expect(posts.at(-1)?.payload).toMatchObject({ hook_event_name: 'SessionIdle' })
    expect(posts.some((post) => post.payload?.background_commands !== undefined)).toBe(false)
  })
})
