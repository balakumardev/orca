import { describe, expect, it, vi } from 'vitest'
import { ACP_PROTOCOL_VERSION, type InitializeResponse } from '../generated/acp-protocol.generated'
import { acpLaunchSpecFor } from '../launch/acp-launch-registry'
import { acpStructuredAgentDefinition } from '../session/acp-structured-agent-definitions'
import { OPENCODE_ACP_DIALECT, OPENCODE_REACTIVE_ACP_DIALECT } from './opencode-dialect'

const initialized = (meta?: Record<string, unknown>): InitializeResponse => ({
  protocolVersion: ACP_PROTOCOL_VERSION,
  ...(meta ? { _meta: meta } : {})
})

describe('opencode session steering', () => {
  it('stays live/queue-only before initialize and enables steering only when advertised', () => {
    for (const dialect of [OPENCODE_ACP_DIALECT, OPENCODE_REACTIVE_ACP_DIALECT]) {
      const steering = dialect.sessionSteering
      expect(steering?.live).toBe(true)
      expect(steering?.supported(initialized())).toBe(false)
      expect(steering?.supported(initialized({ steering: { supported: false } }))).toBe(false)
      expect(steering?.supported(initialized({ steering: { supported: true } }))).toBe(true)
    }

    for (const agent of ['opencode', 'opencode2'] as const) {
      const spec = acpLaunchSpecFor(agent)
      expect(spec).not.toBeNull()
      const definition = acpStructuredAgentDefinition(spec!)
      expect(definition.liveSteering).toBe(true)
      expect(definition.capabilities.steering).toBe('queue')
    }
  })

  it('sends _session/steering and maps OpenCode 2.6.7 reply outcomes', async () => {
    const prompt = [{ type: 'text' as const, text: 'Follow up' }]
    const requestExtension = vi
      .fn()
      .mockResolvedValueOnce({ outcome: 'injected' })
      .mockResolvedValueOnce({ outcome: 'promptRequired', reason: 'noRunningTurn' })
      .mockResolvedValueOnce({ outcome: 'unexpected' })

    const steer = OPENCODE_REACTIVE_ACP_DIALECT.sessionSteering!.steer
    const connection = { requestExtension }

    await expect(steer(connection, 'ses_1', { prompt, clientMessageId: 'm1' })).resolves.toBe(
      'injected'
    )
    await expect(steer(connection, 'ses_1', { prompt, clientMessageId: 'm2' })).resolves.toBe(
      'promptRequired'
    )
    await expect(
      steer(connection, 'ses_1', { prompt, clientMessageId: 'm3' })
    ).resolves.toBeUndefined()

    expect(requestExtension).toHaveBeenNthCalledWith(1, '_session/steering', {
      sessionId: 'ses_1',
      prompt
    })
    expect(requestExtension).toHaveBeenNthCalledWith(2, '_session/steering', {
      sessionId: 'ses_1',
      prompt
    })
  })
})
