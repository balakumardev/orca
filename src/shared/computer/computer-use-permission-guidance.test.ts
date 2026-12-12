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
  helperBundleId: 'com.stablyai.orca.computer-use',
  teamId: 'KHD36T7C97',
  enclosingApp: true
}

describe('computerUsePermissionNextStep', () => {
  it('sends Screen Recording to both entries and resets both bundle ids', () => {
    const step = computerUsePermissionNextStep([granted, screenshotsMissing], subject)
    expect(step).toMatch(
      /^Grant Screen Recording to "Orca" \(com\.stablyai\.orca, team KHD36T7C97\) and to "Orca Computer Use"/
    )
    expect(step).toContain('`tccutil reset ScreenCapture com.stablyai.orca`')
    expect(step).toContain('`tccutil reset ScreenCapture com.stablyai.orca.computer-use`')
    // Which entry macOS consults was measured on one Mac, so the text must not assert it.
    expect(step).not.toContain('macOS checks')
  })

  it('names only the helper when it is its own subject', () => {
    const step = computerUsePermissionNextStep([granted, screenshotsMissing], {
      name: 'Orca Computer Use',
      bundleId: 'com.stablyai.orca.computer-use',
      enclosingApp: false
    })
    expect(step).not.toContain(' and to "')
    expect(step).toContain('remove "Orca Computer Use" from the list')
  })

  it('offers no reset command when the subject has no bundle id', () => {
    const step = computerUsePermissionNextStep([granted, screenshotsMissing], {
      name: 'Orca',
      enclosingApp: true
    })
    expect(step).not.toContain('tccutil')
    expect(step).toContain('remove "Orca" and "Orca Computer Use" from the list')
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
