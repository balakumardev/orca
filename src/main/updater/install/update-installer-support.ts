import { app } from 'electron'
import { getPreCommitInstallFailure } from '../lifecycle/install-failure-message'
import { failServeUpdateHandoff } from '../serve-update-handoff'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import type { AppUpdateOutcome } from '#shared/telemetry/schemas/telemetry-app-event-schemas'
import type { UpdateCheckRun } from '../checks/update-check-run'
import type { UpdateStatusPublisher } from '../lifecycle/update-status-publisher'
import type { UpdaterSettings } from '../lifecycle/updater-settings'
import type { UpdateFeed } from '../releases/update-feed'
import type { InstallHandoff } from './install-handoff'
import type { InstallPreparation } from './install-preparation'
import type { QuitTimeInstall } from './quit-time-install'
import type { RequiredTeamRestart } from './required-team-restart'

export type UpdateInstallerDeps = {
  settings: UpdaterSettings
  feed: UpdateFeed
  check: UpdateCheckRun
  status: UpdateStatusPublisher
  handoff: InstallHandoff
  preparation: InstallPreparation
  quitTimeInstall: QuitTimeInstall
  requiredRestart: RequiredTeamRestart
}

export function desktopRestartForMacInstall(settings: UpdaterSettings, pendingVersion: string) {
  if (process.platform !== 'darwin' || !app.isPackaged || settings.installMode !== 'interactive') {
    return undefined
  }
  const sourceVersion = app.getVersion().trim()
  const targetVersion = pendingVersion.trim()
  return sourceVersion.length > 0 && targetVersion.length > 0 && sourceVersion !== targetVersion
    ? {
        sourceVersion,
        targetVersion,
        ...(app.commandLine.getSwitchValue('user-data-dir')
          ? { userDataDir: app.getPath('userData') }
          : {})
      }
    : undefined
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

export function recoverUpdaterFromFailure(
  updater: Pick<UpdateInstallerDeps, 'handoff' | 'requiredRestart'>,
  recordOutcome: (result: AppUpdateOutcome['result'], reason: AppUpdateOutcome['reason']) => void,
  error?: unknown
): boolean {
  const { handoff, requiredRestart } = updater
  if (!handoff.isRecoverable) {
    return false
  }
  failServeUpdateHandoff('The native updater rejected the install request.')
  handoff.reset()
  recordUpdaterLifecycle(
    'quit_and_install_failed_via_event',
    { errorType: error instanceof Error ? error.name : typeof error },
    {
      level: 'warn',
      message: 'Update install could not start; recovered app state'
    }
  )
  recordOutcome('failed', 'native_install_failed')
  requiredRestart.sendInstallFailure({ state: 'error', ...getPreCommitInstallFailure(error) })
  return true
}
