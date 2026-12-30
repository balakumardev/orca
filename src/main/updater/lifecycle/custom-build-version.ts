import { app } from 'electron'

// Custom builds mark themselves with semver build metadata (1.4.258+custom.3); a hyphenated prerelease is not one.
const CUSTOM_BUILD_VERSION_PATTERN = /\+custom\./

/** Custom builds have no release feed of their own, so every update path must stay inert. */
export function isAutoUpdateDisabledForBuild(version: string = app.getVersion()): boolean {
  return CUSTOM_BUILD_VERSION_PATTERN.test(version)
}
