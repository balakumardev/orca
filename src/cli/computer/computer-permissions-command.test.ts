import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HandlerContext } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'
import { runComputerPermissions } from './computer-permissions-command'

const subject = {
  name: 'Orca',
  bundleId: 'com.stablyai.orca',
  teamId: 'KHD36T7C97',
  enclosingApp: true
}

const status = (overrides: Record<string, unknown> = {}): { result: unknown } => ({
  result: {
    platform: 'darwin',
    helperAppPath: '/Applications/Orca.app/Contents/Resources/Orca Computer Use.app',
    helperUnavailableReason: null,
    permissions: [
      { id: 'accessibility', status: 'granted' },
      { id: 'screenshots', status: 'not-granted' }
    ],
    screenCaptureSubject: subject,
    ...overrides
  }
})

function run(call: ReturnType<typeof vi.fn>, flags: [string, string | boolean][] = []) {
  return runComputerPermissions({
    flags: new Map(flags),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler only calls client.call.
    client: { call } as unknown as HandlerContext['client'],
    cwd: '/tmp',
    json: true
  })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('orca computer permissions', () => {
  it('only reads the status without --id, so no setup helper is stopped or opened', async () => {
    const call = vi.fn().mockResolvedValue(status())
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    await run(call)

    expect(call).toHaveBeenCalledTimes(1)
    expect(call).toHaveBeenCalledWith('computer.permissionsStatus', {})
    const printed = JSON.parse(String(log.mock.calls[0][0])).result
    expect(printed).toMatchObject({ openedSettings: false, launchedHelper: false })
    expect(printed.nextStep).toContain('tccutil reset ScreenCapture com.stablyai.orca')
    expect(printed.nextStep).toContain('team KHD36T7C97')
  })

  it('opens setup only for an explicit id', async () => {
    const call = vi.fn().mockResolvedValue({ result: { platform: 'darwin', launchedHelper: true } })
    vi.spyOn(console, 'log').mockImplementation(() => {})

    await run(call, [['id', 'screenshots']])

    expect(call).toHaveBeenCalledWith('computer.permissions', {
      id: 'screenshots',
      skipGranted: true
    })
  })

  it('never falls back to the opening method on a host that cannot report status', async () => {
    const call = vi.fn().mockRejectedValue(new RuntimeClientError('method_not_found', 'unknown'))
    vi.spyOn(console, 'log').mockImplementation(() => {})

    await expect(run(call)).rejects.toMatchObject({ code: 'unsupported_capability' })
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('reports a locked session as screen_locked, not as missing permissions', async () => {
    const call = vi.fn().mockResolvedValue(status({ sessionLocked: true }))

    await expect(run(call)).rejects.toMatchObject({ code: 'screen_locked' })
  })
})
