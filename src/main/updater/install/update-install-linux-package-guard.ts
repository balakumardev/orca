import { updaterCodedMessage } from '#shared/updater/updater-failure-copy'
import { getLinuxPackageType } from '../linux-package/linux-update-package-type'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import type { RequiredTeamRestart } from './required-team-restart'
import type { UpdateStatusPublisher } from '../lifecycle/update-status-publisher'

/** Returns true when a deb/rpm/unusable marker makes native install unavailable. */
export function blockNativeInstallForLinuxPackage(
  pendingVersion: string,
  status: UpdateStatusPublisher,
  requiredRestart: RequiredTeamRestart,
  recordOutcome: (result: 'deferred', reason: 'externally_managed') => void
): boolean {
  const linuxPackageType = getLinuxPackageType()
  if (linuxPackageType === 'deb' || linuxPackageType === 'rpm') {
    recordUpdaterLifecycle('linux_package_manual_install_required', {
      packageType: linuxPackageType,
      version: pendingVersion || null
    })
    recordOutcome('deferred', 'externally_managed')
    status.notifyWindow('updater:quitAndInstallAborted')
    return true
  }
  if (linuxPackageType === 'unusable') {
    recordUpdaterLifecycle(
      'linux_package_marker_unusable',
      { version: pendingVersion || null },
      { level: 'warn', message: 'Linux package marker is unusable; native install blocked' }
    )
    recordOutcome('deferred', 'externally_managed')
    status.notifyWindow('updater:quitAndInstallAborted')
    requiredRestart.sendInstallFailure({
      state: 'error',
      ...updaterCodedMessage('linuxPackageMarkerUnusable'),
      ...(pendingVersion ? { version: pendingVersion } : {})
    })
    return true
  }
  return false
}
