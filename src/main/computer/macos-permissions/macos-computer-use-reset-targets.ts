import { posix } from 'node:path'
import { readMacosBundleId } from '../../macos-permissions/macos-tcc-reset'

export type ComputerUseResetTarget = {
  service: 'Accessibility' | 'ScreenCapture'
  bundleId: string
}

/** `X.app` for a helper at `X.app/Contents/Resources/<helper>.app`; null for a helper that stands alone. */
export function enclosingAppBundlePath(helperAppPath: string): string | null {
  const resources = posix.dirname(helperAppPath)
  const contents = posix.dirname(resources)
  const app = posix.dirname(contents)
  const nested =
    posix.basename(resources) === 'Resources' && posix.basename(contents) === 'Contents'
  return nested && posix.extname(app) === '.app' ? app : null
}

// Why: a stale Screen Recording row can sit on the helper or on the app that contains it, and a toggle never repairs it.
export async function listComputerUseResetTargets(
  helperAppPath: string,
  helperBundleId: string,
  readBundleId: (appPath: string) => Promise<string | null> = readMacosBundleId
): Promise<ComputerUseResetTarget[]> {
  const targets: ComputerUseResetTarget[] = [
    { service: 'Accessibility', bundleId: helperBundleId },
    { service: 'ScreenCapture', bundleId: helperBundleId }
  ]
  const enclosingPath = enclosingAppBundlePath(helperAppPath)
  const enclosingId = enclosingPath ? await readBundleId(enclosingPath) : null
  if (enclosingId && enclosingId !== helperBundleId) {
    targets.push({ service: 'ScreenCapture', bundleId: enclosingId })
  }
  return targets
}
