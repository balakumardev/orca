import { describe, expect, it } from 'vitest'

import { isAutoUpdateDisabledForBuild } from './updater-state'

describe('isAutoUpdateDisabledForBuild', () => {
  it.each([
    ['1.4.258+custom.3', true],
    ['1.4.258-rc.1+custom.2', true],
    ['1.4.258', false],
    ['1.4.258-rc.1', false],
    ['1.4.258-custom.1', false],
    ['1.4.258+sha.abc123', false]
  ])('classifies %s as disabled=%s', (version, expected) => {
    expect(isAutoUpdateDisabledForBuild(version)).toBe(expected)
  })

  it('does not treat a missing version as a custom build', () => {
    expect(isAutoUpdateDisabledForBuild()).toBe(false)
    expect(isAutoUpdateDisabledForBuild('1.4.258+custom.7')).toBe(true)
  })
})
