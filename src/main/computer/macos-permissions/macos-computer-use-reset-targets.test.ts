import { describe, expect, it, vi } from 'vitest'
import {
  enclosingAppBundlePath,
  listComputerUseResetTargets
} from './macos-computer-use-reset-targets'

const HELPER = '/Applications/Orca.app/Contents/Resources/Orca Computer Use.app'
const HELPER_ID = 'com.stablyai.orca.computer-use'

describe('listComputerUseResetTargets', () => {
  it('resets Screen Recording for the helper and for the app that contains it', async () => {
    const readBundleId = vi.fn().mockResolvedValue('com.stablyai.orca')

    const targets = await listComputerUseResetTargets(HELPER, HELPER_ID, readBundleId)

    expect(readBundleId).toHaveBeenCalledWith('/Applications/Orca.app')
    expect(targets).toEqual([
      { service: 'Accessibility', bundleId: HELPER_ID },
      { service: 'ScreenCapture', bundleId: HELPER_ID },
      { service: 'ScreenCapture', bundleId: 'com.stablyai.orca' }
    ])
  })

  it('never resets Accessibility for the enclosing app', async () => {
    const targets = await listComputerUseResetTargets(
      HELPER,
      HELPER_ID,
      vi.fn().mockResolvedValue('com.stablyai.orca')
    )
    expect(targets.filter((t) => t.service === 'Accessibility')).toEqual([
      { service: 'Accessibility', bundleId: HELPER_ID }
    ])
  })

  it('resets only the helper when it stands alone or the enclosing id cannot be read', async () => {
    const readBundleId = vi.fn().mockResolvedValue(null)
    const alone = await listComputerUseResetTargets(
      '/tmp/dev/Orca Computer Use.app',
      HELPER_ID,
      readBundleId
    )
    const unreadable = await listComputerUseResetTargets(HELPER, HELPER_ID, readBundleId)

    expect(alone).toHaveLength(2)
    expect(unreadable).toHaveLength(2)
    expect(readBundleId).toHaveBeenCalledTimes(1)
  })

  it('finds the enclosing app only for the nested layout', () => {
    expect(enclosingAppBundlePath(HELPER)).toBe('/Applications/Orca.app')
    expect(
      enclosingAppBundlePath('/Applications/Orca.app/Contents/MacOS/Orca Computer Use.app')
    ).toBeNull()
    expect(
      enclosingAppBundlePath('/Applications/Tools/Contents/Resources/Orca Computer Use.app')
    ).toBeNull()
  })
})
