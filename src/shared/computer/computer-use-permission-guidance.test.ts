import { describe, expect, it } from 'vitest'
import { computerUsePermissionNextStep } from './computer-use-permission-guidance'
import type { ComputerUsePermissionState } from './computer-use-permissions-types'

const granted: ComputerUsePermissionState = { id: 'accessibility', status: 'granted' }
const accessibilityMissing: ComputerUsePermissionState = {
  id: 'accessibility',
  status: 'not-granted'
}
const screenshotsMissing: ComputerUsePermissionState = { id: 'screenshots', status: 'not-granted' }
const subject = {
  name: 'Orca',
  bundleId: 'com.stablyai.orca',
  teamId: 'KHD36T7C97',
  enclosingApp: true
}

describe('computerUsePermissionNextStep', () => {
  it('sends Screen Recording to the app macOS checks and resets that app, not the helper', () => {
    const step = computerUsePermissionNextStep([granted, screenshotsMissing], subject)
    expect(step).toMatch(
      /^Grant Screen Recording to "Orca" \(com\.stablyai\.orca, team KHD36T7C97\)/
    )
    expect(step).toContain('`tccutil reset ScreenCapture com.stablyai.orca`')
    expect(step).not.toContain('computer-use')
    // Which entry macOS consults was measured on one Mac, so the text must not assert it.
    expect(step).not.toContain('macOS checks')
  })

  it('offers no reset command when the subject has no bundle id', () => {
    const step = computerUsePermissionNextStep([granted, screenshotsMissing], {
      name: 'Orca',
      enclosingApp: true
    })
    expect(step).not.toContain('tccutil')
    expect(step).toContain('remove the "Orca" entry')
  })

  it('keeps Accessibility on the helper entry and reports one missing permission at a time', () => {
    const step = computerUsePermissionNextStep([accessibilityMissing, screenshotsMissing], subject)
    expect(step).toBe('Grant Accessibility to Orca Computer Use, then retry get-app-state.')
  })

  it('has no step when everything is granted', () => {
    expect(
      computerUsePermissionNextStep([granted, { id: 'screenshots', status: 'granted' }], subject)
    ).toBeNull()
  })
})
