import { getPreCommitInstallFailure } from '../lifecycle/install-failure-message'
import type { AppUpdateOutcome } from '#shared/telemetry/schemas/telemetry-app-event-schemas'
import { failServeUpdateHandoff } from '../serve-update-handoff'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import type { InstallHandoff } from './install-handoff'
import type { RequiredTeamRestart } from './required-team-restart'

export type UpdateInstallRecoveryDeps = {
  handoff: InstallHandoff
  requiredRestart: RequiredTeamRestart
  recordOutcome: (result: AppUpdateOutcome['result'], reason: AppUpdateOutcome['reason']) => void
}

export function failMacStagingWithRecovery(error: unknown, deps: UpdateInstallRecoveryDeps): void {
  if (!deps.handoff.isRecoverable) {
    return
  }
  recoverFromFailure(undefined, error, deps)
}

export function recoverFromFailure(
  _unused: unknown,
  error: unknown,
  deps: UpdateInstallRecoveryDeps
): boolean {
  const { handoff, requiredRestart } = deps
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
  deps.recordOutcome('failed', 'native_install_failed')
  requiredRestart.sendInstallFailure({ state: 'error', ...getPreCommitInstallFailure(error) })
  return true
}
