import { join, resolve } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { DEV_LAUNCHER_DIR } from '../installation/cli-install-constants'

const PRODUCTION_PROFILE_DIR_NAME = 'orca'

/**
 * An unpackaged app on the default `orca` profile is a source build used as the real app; dev instances use orca-dev, orca-dev-wt or a custom profile.
 * Windows is left as it was: `ensureDevLauncher` writes no `orca.cmd` there, and WSL guests only hold `orca-dev`.
 */
export function isProductionProfile(): boolean {
  if (process.platform === 'win32' || !hasAppEnvironment()) {
    return false
  }
  try {
    const app = getAppEnvironment()
    const left = resolve(app.getPath('userData'))
    const right = resolve(join(app.getPath('appData'), PRODUCTION_PROFILE_DIR_NAME))
    // macOS volumes are case-insensitive by default; orca-dev-session-handoff.mjs folds case the same way.
    return process.platform === 'darwin'
      ? left.toLowerCase() === right.toLowerCase()
      : left === right
  } catch {
    // An environment that cannot name its paths keeps the old unpackaged-means-dev answer.
    return false
  }
}

/** The app's own launcher dir, holding profile-aware `orca` and `orca-dev`; null off the production profile. */
export function productionProfileLauncherDir(): string | null {
  return isProductionProfile()
    ? join(getAppEnvironment().getPath('userData'), ...DEV_LAUNCHER_DIR)
    : null
}

/** A caller's devMode (set by the dev CLI launcher) names `orca-dev` only when this app is not on the production profile, where that launcher cannot reach it. */
export function honoredDevCliCommand(devMode: boolean | undefined): 'orca-dev' | undefined {
  return devMode === true && !isProductionProfile() ? 'orca-dev' : undefined
}
