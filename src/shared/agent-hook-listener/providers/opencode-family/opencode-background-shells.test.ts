import { describe, expect, it } from 'vitest'

import type { AgentMainAgentStatus } from '../../../agent-status/lifecycle/main-agent-status'
import { createHookListenerState } from '../../listener-state'
import { upsertBoundedAgentHookStatus } from '../../state/agent-hook-status-cache'
import { normalizeOpenCodeFamilyEvent } from './opencode-family-events'

const PANE_KEY = 'tab-1:11111111-1111-4111-8111-111111111111'
const WORKING_LEAD: AgentMainAgentStatus = { state: 'working', stateStartedAt: 1_000 }
const SHELLS = ['tail -f deploy.log']

describe('OpenCode turns held open by background shells', () => {
  it('keeps a finished turn working as monitoring and announces the turn end once', () => {
    const held = normalizeOpenCodeFamilyEvent(
      'opencode2',
      createHookListenerState(),
      'SessionBusy',
      '',
      PANE_KEY,
      { root_state: 'done', background_commands: SHELLS },
      WORKING_LEAD
    )

    expect(held).toMatchObject({
      state: 'working',
      workingMode: 'monitoring',
      backgroundCommands: SHELLS,
      mainAgent: { state: 'done' }
    })
    expect(held?.turnCompletedAt).toBe(held?.mainAgent?.stateStartedAt)
  })

  it('restates the held turn stamp on the all-clear so the turn end is not announced twice', () => {
    const state = createHookListenerState()
    const held = normalizeOpenCodeFamilyEvent(
      'opencode2',
      state,
      'SessionBusy',
      '',
      PANE_KEY,
      { root_state: 'done', background_commands: SHELLS },
      WORKING_LEAD
    )
    if (!held?.turnCompletedAt) {
      throw new Error('expected the held row to carry a turn-end stamp')
    }
    upsertBoundedAgentHookStatus(state, {
      paneKey: PANE_KEY,
      connectionId: null,
      hookEventName: 'SessionBusy',
      payload: held
    })

    const allClear = normalizeOpenCodeFamilyEvent('opencode2', state, 'SessionIdle', '', PANE_KEY, {
      root_state: 'done'
    })

    expect(allClear).toMatchObject({ state: 'done', turnCompletedAt: held.turnCompletedAt })
  })

  it('does not call a running turn monitoring even when shells are listed', () => {
    const running = normalizeOpenCodeFamilyEvent(
      'opencode2',
      createHookListenerState(),
      'SessionBusy',
      '',
      PANE_KEY,
      { root_state: 'working', background_commands: SHELLS },
      WORKING_LEAD
    )

    expect(running?.state).toBe('working')
    expect(running?.workingMode).toBeUndefined()
    expect(running?.backgroundCommands).toBeUndefined()
  })

  it('treats a shell that waits on worker agents as agent work, not monitoring, as Claude does', () => {
    const waiting = normalizeOpenCodeFamilyEvent(
      'opencode2',
      createHookListenerState(),
      'SessionBusy',
      '',
      PANE_KEY,
      { root_state: 'done', background_commands: ['orca orchestration check --wait'] },
      WORKING_LEAD
    )

    expect(waiting?.state).toBe('working')
    expect(waiting?.workingMode).toBeUndefined()
    expect(waiting?.backgroundCommands).toBeUndefined()
    expect(waiting?.turnCompletedAt).toBeUndefined()
  })

  it('gives a cancelled turn held by shells no turn-end stamp', () => {
    const cancelled = normalizeOpenCodeFamilyEvent(
      'opencode2',
      createHookListenerState(),
      'SessionBusy',
      '',
      PANE_KEY,
      {
        root_state: 'done',
        root_turn_error_name: 'MessageAbortedError',
        background_commands: SHELLS
      },
      WORKING_LEAD
    )

    expect(cancelled).toMatchObject({ state: 'working', workingMode: 'monitoring' })
    expect(cancelled?.turnCompletedAt).toBeUndefined()
  })
})
