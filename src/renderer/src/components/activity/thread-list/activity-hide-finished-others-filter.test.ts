// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentStatusEntry } from '#shared/agent-status/contracts/agent-status-types'
import type { Worktree } from '#shared/worktree/types'
import { createActivityStoredFlag } from '../activity-stored-flag'
import type { AgentPaneThread } from '../threads/activity-thread-types'
import {
  isFinishedThreadStartedByAnotherParty,
  isThreadActiveOrNeedsAttention
} from './activity-hide-finished-others-filter'

function makeWorktree(overrides: Partial<Worktree> = {}): Worktree {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: predicate only reads provenance fields.
  return {
    id: 'wt-1',
    repoId: 'repo-1',
    path: '/tmp/wt-1',
    ...overrides
  } as Worktree
}

function makeWorkerEntry(state: AgentStatusEntry['state'] = 'done'): AgentStatusEntry {
  return {
    paneKey: 'tab-1:leaf-1',
    state,
    prompt: '',
    updatedAt: 0,
    stateStartedAt: 0,
    stateHistory: [],
    orchestration: {
      dispatchId: 'ctx_1',
      orchestrationRunId: 'run_1',
      taskId: 'task_1'
    }
  }
}

function makeThread(
  overrides: Partial<
    Pick<
      AgentPaneThread,
      | 'currentAgentEntry'
      | 'paneEntry'
      | 'latestEvent'
      | 'worktree'
      | 'currentAgentState'
      | 'migrationUnsupportedPtyId'
    >
  > = {}
) {
  return {
    currentAgentEntry: null,
    paneEntry: undefined,
    latestEvent: null,
    worktree: makeWorktree(),
    currentAgentState: null,
    migrationUnsupportedPtyId: undefined,
    ...overrides
  }
}

describe('createActivityStoredFlag defaultValue', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('defaults to true when unset and honors explicit 0 and 1 values', () => {
    const key = `orca-custom.test.${Math.random()}`
    const flag = createActivityStoredFlag(key, true)
    expect(flag.get()).toBe(true)

    flag.set(false)
    expect(window.localStorage.getItem(key)).toBe('0')
    expect(createActivityStoredFlag(key, true).get()).toBe(false)

    window.localStorage.setItem(key, '1')
    expect(createActivityStoredFlag(key, true).get()).toBe(true)
  })

  it('defaults to true when localStorage throws', () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    try {
      expect(createActivityStoredFlag(`orca-custom.err.${Math.random()}`, true).get()).toBe(true)
    } finally {
      spy.mockRestore()
    }
  })
})

describe('isFinishedThreadStartedByAnotherParty', () => {
  const noBot = () => false
  const isBot = () => true

  it('never hides user-started rows even when finished', () => {
    expect(isFinishedThreadStartedByAnotherParty(makeThread(), noBot)).toBe(false)
    expect(
      isFinishedThreadStartedByAnotherParty(
        makeThread({
          currentAgentState: null,
          paneEntry: {
            paneKey: 'tab-1:leaf-1',
            state: 'done',
            prompt: '',
            updatedAt: 0,
            stateStartedAt: 0,
            stateHistory: []
          }
        }),
        noBot
      )
    ).toBe(false)
  })

  it('hides finished rows from bots, workers, botOwner, automation, and CLI workspaces', () => {
    expect(
      isFinishedThreadStartedByAnotherParty(makeThread({ currentAgentState: null }), isBot)
    ).toBe(true)
    expect(
      isFinishedThreadStartedByAnotherParty(
        makeThread({ currentAgentState: null, paneEntry: makeWorkerEntry('done') }),
        noBot
      )
    ).toBe(true)
    expect(
      isFinishedThreadStartedByAnotherParty(
        makeThread({
          worktree: makeWorktree({
            botOwner: { installationId: 'inst-1', botId: 'b1', how: 'created' }
          })
        }),
        noBot
      )
    ).toBe(true)
    expect(
      isFinishedThreadStartedByAnotherParty(
        makeThread({
          worktree: makeWorktree({
            // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: predicate only reads provenance kind.
            automationProvenance: {
              kind: 'created-by-automation'
            } as Worktree['automationProvenance']
          })
        }),
        noBot
      )
    ).toBe(true)
    expect(
      isFinishedThreadStartedByAnotherParty(
        makeThread({
          worktree: makeWorktree({
            // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: predicate only reads provenance kind.
            cliProvenance: { kind: 'created-by-cli' } as Worktree['cliProvenance']
          })
        }),
        noBot
      )
    ).toBe(true)
  })

  it('keeps working, monitoring, blocked, waiting, unverifiable, live idle, and migration-blocked rows visible', () => {
    for (const state of [
      'working',
      'monitoring',
      'blocked',
      'waiting',
      'unverifiable',
      'idle'
    ] as const) {
      const thread = makeThread({ currentAgentState: state })
      expect(isThreadActiveOrNeedsAttention(thread)).toBe(true)
      expect(isFinishedThreadStartedByAnotherParty(thread, isBot)).toBe(false)
    }

    for (const state of ['working', 'blocked', 'waiting'] as const) {
      const thread = makeThread({ currentAgentState: null, paneEntry: makeWorkerEntry(state) })
      expect(isThreadActiveOrNeedsAttention(thread)).toBe(true)
      expect(isFinishedThreadStartedByAnotherParty(thread, noBot)).toBe(false)
    }

    expect(
      isFinishedThreadStartedByAnotherParty(
        makeThread({
          currentAgentState: null,
          migrationUnsupportedPtyId: 'pty-1'
        }),
        isBot
      )
    ).toBe(false)
  })
})
