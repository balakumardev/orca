import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Automation } from '#shared/automations/automation-definition'
import type { OrcaSessionId } from '#shared/agent-session/identity/orca-session-address'
import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { HOST_TEST_NOW } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { eventually } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import { OrchestrationDb } from '../../runtime/orchestration/db/orchestration-db'
import { withCatalogReads } from '../../runtime/construction/test-context/catalog-reads-fixture'
import { sessionTabPlaceCheck } from '../../runtime/orchestration/mailbox/routing/structured-session-mail-address'
import { readAgentSessionRecordStore } from '../../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import {
  closeFinishedAutomationRunSession,
  closeStaleFinishedBotTabsOnStart,
  ORPHAN_WORKER_TAB_GRACE_MS,
  STALE_BOT_TAB_EVICTED_GRACE_MS
} from './bot-finished-run-cleanup'
import { BotItemWriteRevisions } from '../items/bot-item-write-revisions'
import { BotItemsStore } from '../items/bot-items-store'
import {
  addOpenItem,
  asRuntime,
  asyncItemsRemote,
  attachChat,
  BG_TASK_CHAT,
  botLoc,
  HOME,
  makeBot,
  NO_TASK_CHAT,
  TASK_CHAT
} from './bot-finished-chat-close.test-fixture'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: literal is a valid UUID OrcaSessionId test fixture.
const WORKER_TAB = '9a1c4c55-1f7e-4c55-9d43-1b1a8c3c2199' as OrcaSessionId

describe('bot-finished-run-cleanup', () => {
  let rig: QueuedMessageTestRig | undefined
  let db: OrchestrationDb | undefined
  let itemsStore: BotItemsStore | undefined
  let tmpDir: string | undefined

  afterEach(async () => {
    setStructuredAgentSessionHost(null)
    await rig?.dispose()
    db?.close()
    itemsStore?.dispose()
    void (tmpDir && rmSync(tmpDir, { recursive: true, force: true }))
    rig = db = itemsStore = tmpDir = undefined
  })

  async function setup(now: () => number = () => HOST_TEST_NOW) {
    tmpDir = mkdtempSync(join(tmpdir(), 'orca-finished-run-cleanup-'))
    const d = (db = new OrchestrationDb(join(tmpDir, 'orchestration.db')))
    const store = (itemsStore = BotItemsStore.open(join(tmpDir, 'bot-items.sqlite')))
    const r = (rig = await createQueuedMessageTestRig({
      sessionId: TASK_CHAT,
      location: botLoc(),
      now,
      restartable: true
    }))
    setStructuredAgentSessionHost(r.host)
    await eventually(() =>
      expect(r.host.collaboratorsForTests().sessions.get(TASK_CHAT)?.child?.phase).toBe('ready')
    )
    expect(await attachChat(r.host, HOME, 'thread-home')).toMatchObject({ ok: true })
    await r.host.tabs.setSessionTabVisibility(HOME, true)
    const bot = makeBot(HOME)
    const automations: Automation[] = []
    const itemWrites = new BotItemWriteRevisions()
    const runtime = asRuntime({
      listAutomations: () => automations,
      parts: {
        bots: {
          records: { list: () => [bot], assertEnabled: () => {} },
          botItems: { existingStore: async () => asyncItemsRemote(store), itemWrites }
        },
        host: {
          requireStore: () =>
            withCatalogReads({
              getFolderWorkspaces: () => [],
              getBots: () => [bot],
              getBotsIncludingPending: () => [bot]
            })
        },
        orchestration: { getExistingOrchestrationDb: () => d, getOrchestrationDb: () => d },
        commands: { automations: { list: () => automations } },
        chats: {
          chatTabPeople: () => ['owner'],
          teammateChatTabSessionIds: () => new Set<string>()
        }
      }
    })
    const reconcile = (succeeded: boolean) => ({
      automationId: 'auto-1',
      bot,
      scheduledFor: HOST_TEST_NOW,
      rerun: false,
      succeeded
    })
    return { r, d, store, bot, runtime, reconcile }
  }

  it('closes a succeeded idle-released background automation run and skips failed or open-item runs', async () => {
    const { r, store, bot, runtime, reconcile } = await setup()
    await r.host.tabs.setSessionTabVisibility(TASK_CHAT, false, undefined, { background: true })
    await r.host.releaseIdleSession(TASK_CHAT)
    const place = sessionTabPlaceCheck(readAgentSessionRecordStore()!)
    expect(place(TASK_CHAT)).toBe('background')

    // Failed runs stay for reconciliation/inspection.
    expect(
      await closeFinishedAutomationRunSession(runtime, r.host, TASK_CHAT, reconcile(false))
    ).toBe(false)
    expect(place(TASK_CHAT)).toBe('background')

    // Runs holding an open bot item stay.
    addOpenItem(store, bot.id, TASK_CHAT, 'Open work')
    expect(
      await closeFinishedAutomationRunSession(runtime, r.host, TASK_CHAT, reconcile(true))
    ).toBe(false)
    expect(place(TASK_CHAT)).toBe('background')

    // Clean succeeded background run closes immediately.
    expect(await attachChat(r.host, BG_TASK_CHAT, 'thread-bg')).toMatchObject({ ok: true })
    await r.host.tabs.setSessionTabVisibility(BG_TASK_CHAT, false, undefined, { background: true })
    await r.host.releaseIdleSession(BG_TASK_CHAT)
    expect(
      await closeFinishedAutomationRunSession(runtime, r.host, BG_TASK_CHAT, reconcile(true))
    ).toBe(true)
    expect(place(BG_TASK_CHAT)).toBe('closed')
    expect(place(HOME)).toBe('tab')
  })

  it('keeps visible tabs and Home chats untouched in closeFinishedAutomationRunSession', async () => {
    const { r, runtime, reconcile } = await setup()
    await r.host.tabs.setSessionTabVisibility(TASK_CHAT, true)
    await r.host.releaseIdleSession(TASK_CHAT)
    expect(
      await closeFinishedAutomationRunSession(runtime, r.host, TASK_CHAT, reconcile(true))
    ).toBe(false)
    expect(await closeFinishedAutomationRunSession(runtime, r.host, HOME, reconcile(true))).toBe(
      false
    )
  })

  it('retires stale evicted bot-home tabs and orphaned released-worker tabs at host start', async () => {
    let clock = HOST_TEST_NOW
    const { r, d, store, bot, runtime } = await setup(() => clock)
    const place = sessionTabPlaceCheck(readAgentSessionRecordStore()!)

    // Idle-evict a finished bot-home tab (TASK_CHAT).
    const first = r.send('run prompt')
    await first.result
    await r.settleAccepted(first.id, 'done')
    await r.host.tabs.setSessionTabVisibility(TASK_CHAT, true)
    await r.host.releaseIdleSession(TASK_CHAT)
    await r.host.deps.store.updateRecord(TASK_CHAT, {
      kind: 'last-turn',
      lastTurn: {
        state: 'settled',
        at: HOST_TEST_NOW,
        outcome: 'success',
        prompt: 'run prompt',
        reply: 'done'
      }
    })

    // Second bot-home tab with an open item must stay open even after idle eviction.
    expect(await attachChat(r.host, NO_TASK_CHAT, 'thread-open-item')).toMatchObject({ ok: true })
    await r.host.tabs.setSessionTabVisibility(NO_TASK_CHAT, true)
    await r.host.releaseIdleSession(NO_TASK_CHAT)
    await r.host.deps.store.updateRecord(NO_TASK_CHAT, {
      kind: 'last-turn',
      lastTurn: { state: 'settled', at: HOST_TEST_NOW, outcome: 'success', prompt: 'open work' }
    })
    addOpenItem(store, bot.id, NO_TASK_CHAT, 'Still open')

    // Released worker tab whose worktree does not exist on disk.
    const missingWorktree = `repo-1::${join(tmpDir!, 'does-not-exist')}`
    expect(
      await attachChat(r.host, WORKER_TAB, 'thread-worker', {
        executionHostId: LOCAL_EXECUTION_HOST_ID,
        wslDistro: null,
        workspaceId: missingWorktree,
        workspaceKind: 'git-worktree'
      })
    ).toMatchObject({ ok: true })
    await r.host.tabs.setSessionTabVisibility(WORKER_TAB, true)
    await r.host.releaseIdleSession(WORKER_TAB)
    await r.host.deps.store.updateRecord(WORKER_TAB, {
      kind: 'last-turn',
      lastTurn: { state: 'settled', at: HOST_TEST_NOW, outcome: 'success', prompt: 'w' }
    })
    d.db
      .prepare(
        `INSERT INTO worker_terminal_resources (
          id, origin_dispatch_id, owner_dispatch_id, terminal_handle, pane_key,
          ownership_state, release_state
        ) VALUES (?, ?, ?, ?, ?, 'released', 'released')`
      )
      .run('wtr-1', 'ctx-1', 'ctx-1', 'h-1', `structured-agent-session-${WORKER_TAB}:leaf-1`)

    // Advance clock past the evicted grace period (and well under orphan grace, which pathGone already satisfies).
    clock = HOST_TEST_NOW + Math.min(STALE_BOT_TAB_EVICTED_GRACE_MS, ORPHAN_WORKER_TAB_GRACE_MS) + 1
    const closed = await closeStaleFinishedBotTabsOnStart(runtime)
    expect(closed).toBe(2)
    expect(place(TASK_CHAT)).toBe('closed')
    expect(place(WORKER_TAB)).toBe('closed')
    expect(place(NO_TASK_CHAT)).toBe('tab')
    expect(place(HOME)).toBe('tab')
  })
})
