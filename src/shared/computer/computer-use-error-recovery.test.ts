import { describe, expect, it } from 'vitest'
import { computerUseErrorRecoveryData } from './computer-use-error-recovery'

describe('computerUseErrorRecoveryData permission_denied', () => {
  it('sends a Screen Recording denial to the read-only status command and never to the setup window', () => {
    const steps = computerUseErrorRecoveryData(
      'permission_denied',
      'Screen Recording is not granted for "Orca" (com.stablyai.orca, team KHD36T7C97).'
    )?.nextSteps
    expect(steps?.[0]).toContain('`orca computer permissions --json` (read-only)')
    expect(steps?.[0]).not.toContain('--id')
    expect(steps?.join(' ')).toContain('tccutil reset ScreenCapture <bundle id>')
  })

  it('keeps the generic permission steps for a denial that is not about Screen Recording', () => {
    const steps = computerUseErrorRecoveryData(
      'permission_denied',
      'Accessibility permission is required for Orca Computer Use.'
    )?.nextSteps
    expect(steps?.[0]).toContain('--id accessibility --json')
  })

  it('keeps the elevated-target denial unchanged', () => {
    const steps = computerUseErrorRecoveryData('permission_denied', 'target_elevated')?.nextSteps
    expect(steps?.[0]).toContain('Do not retry')
  })
})
