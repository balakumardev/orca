import type {
  InstallReadiness,
  QuitAndInstallAdmission,
  UpdateStatus
} from '#shared/updater/update-status-types'
import type { DownloadBackoff } from './custom-update-backoff'
import type { CycleResult } from './custom-update-cycle'

export function resolveCustomRetryDelay(
  result: CycleResult,
  backoff: DownloadBackoff,
  offlineRetryMs: number
): number | null {
  if (result.outcome === 'staged') {
    backoff.reset()
  }
  if (result.outcome !== 'failed') {
    return null
  }
  const { failure, candidate, downloadShown } = result
  if (candidate && downloadShown && (failure.kind === 'network' || failure.kind === 'download')) {
    return backoff.failed(candidate.manifest.version)
  }
  return failure.kind === 'network' ? offlineRetryMs : null
}

export function evaluateCustomQuitAndInstall(args: {
  isBusy: boolean
  isStaged: boolean
}): QuitAndInstallAdmission | null {
  if (args.isBusy) {
    return { accepted: true, deferred: true }
  }
  if (!args.isStaged) {
    return { accepted: false, reason: 'version-mismatch' }
  }
  return null
}

export function evaluateCustomInstallReadiness(args: {
  isBusy: boolean
  isStaged: boolean
  stagedStatus: UpdateStatus | null
  expectedVersion?: string
}): InstallReadiness {
  if (args.isBusy) {
    return { ok: false, reason: 'busy' }
  }
  if (
    !args.isStaged ||
    args.stagedStatus?.state !== 'downloaded' ||
    (args.expectedVersion !== undefined && args.stagedStatus.version !== args.expectedVersion)
  ) {
    return { ok: false, reason: 'version-mismatch' }
  }
  return { ok: true }
}
