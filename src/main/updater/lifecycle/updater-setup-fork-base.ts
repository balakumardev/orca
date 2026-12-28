import type { UpdateStatus } from '../../../shared/updater/update-status-types'
import type { UpdaterCollaborators } from '../updater-collaborators'
import type { UpdateInstallMode, UpdateInstallTrigger } from './updater-state'

/** Fork-visible updater hooks used by custom setup subclasses. */
export abstract class UpdaterSetupForkBase {
  protected abstract readonly updater: UpdaterCollaborators

  protected get currentStatus(): UpdateStatus {
    return this.updater.status.current
  }

  protected get updateInstallMode(): UpdateInstallMode {
    return this.updater.settings.installMode
  }

  protected hasInstallableDownloadedVersion(): boolean {
    return this.updater.available.isInstallable()
  }

  protected getPendingInstallVersion(): string {
    return this.updater.status.pendingInstallVersion()
  }

  protected getKnownReleaseUrl(): string | undefined {
    return this.updater.available.releaseUrl ?? undefined
  }

  protected async performQuitAndInstall(
    trigger: UpdateInstallTrigger = 'manual',
    isCurrentTeamRestart?: () => boolean
  ): Promise<void> {
    await this.updater.installer.run(trigger, isCurrentTeamRestart)
  }

  protected commitStagedMacInstall(): void {
    this.updater.installer.commitStagedMacInstall()
  }

  protected finishMacStaging(): string | null {
    return this.updater.macStaging.finish()
  }

  protected failMacStaging(error: unknown): void {
    this.updater.installer.failMacStaging(error)
  }

  protected isAwaitingMacStaging(): boolean {
    return this.updater.installer.isAwaitingMacStaging()
  }

  protected sendStatus(status: UpdateStatus, options?: { force?: boolean }): void {
    this.updater.status.send(status, options)
  }

  protected get quitAndInstallInProgress(): boolean {
    return this.updater.handoff.isInProgress
  }

  protected get pendingQuitAndInstallTimer(): object | null {
    const { handoff } = this.updater
    return handoff.isRequested && !handoff.isInProgress ? handoff : null
  }

  protected handleQuitAndInstallFailure(error?: unknown): boolean {
    return this.updater.installer.recoverFromFailure(error)
  }

  protected invokeNativeQuitAndInstall(silent: boolean): void {
    const { feed, settings } = this.updater
    const supervisorOwnsRelaunch = settings.installMode === 'supervised-headless-serve'
    feed.autoUpdater().quitAndInstall(silent, !supervisorOwnsRelaunch)
  }
}
