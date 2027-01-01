import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import * as installerSessionRelease from '../lifecycle/updater-installer-session-release'
import { refreshDesktopRestartCommit } from '../lifecycle/serve-supervisor-install-park'
import type { InstallHandoff } from './install-handoff'
import type { QuitTimeInstall } from './quit-time-install'

export type MacStagingInstallCommitterDeps = {
  handoff: InstallHandoff
  quitTimeInstall: QuitTimeInstall
  pendingInstallVersion: () => string
  recordOutcome: (result: 'handoff', reason: 'none') => void
}

export function recordPostCommitCleanupFailure(error: unknown): void {
  recordUpdaterLifecycle(
    'post_commit_cleanup_failed',
    { errorType: error instanceof Error ? error.name : typeof error },
    {
      level: 'warn',
      message: 'Update install cleanup failed after commit; install already applied'
    }
  )
}

export function isAwaitingMacStagingInstall(
  deps: Pick<MacStagingInstallCommitterDeps, 'handoff' | 'quitTimeInstall'>
): boolean {
  return deps.quitTimeInstall.isMacStagingDeferred() && deps.handoff.isRecoverable
}

export function commitStagedMacInstall(deps: MacStagingInstallCommitterDeps): void {
  const { handoff, quitTimeInstall } = deps
  if (!isAwaitingMacStagingInstall({ handoff, quitTimeInstall })) {
    return
  }
  handoff.clearMacStagingTimer()
  handoff.commit()
  void refreshDesktopRestartCommit()
  deps.recordOutcome('handoff', 'none')
  recordUpdaterLifecycle('macos_deferred_staging_committed', {
    version: deps.pendingInstallVersion() || null
  })
  try {
    installerSessionRelease.releaseSessionsForInstaller()
  } catch (error) {
    recordPostCommitCleanupFailure(error)
  }
}
