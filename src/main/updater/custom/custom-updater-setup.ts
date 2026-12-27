import type { BrowserWindow } from 'electron'
import type {
  QuitAndInstallAdmission,
  UpdateCheckOptions
} from '../../../shared/updater/update-status-types'
import { isAutoUpdateDisabledForBuild, type UpdateInstallTrigger } from '../lifecycle/updater-state'
import { UpdaterSetup, type UpdaterSetupOptions } from '../lifecycle/updater-setup'
import {
  abandonDeferredMacInstall,
  isMacInstallRequested
} from '../mac-install/updater-mac-install'
import { createDefaultCustomUpdater } from './custom-updater-defaults'
import type { CustomUpdaterPort } from './custom-updater-types'

/**
 * Upstream's updater with the fork's self-updater in front of it (patch self-updater). On a `+custom.` build
 * upstream's own updater is off, so the fork's module answers the check, download and restart requests; every
 * other build, and every request the module declines, runs upstream's code unchanged. Living in a subclass keeps
 * upstream's `updater-setup.ts` untouched: the only upstream seam is `invokeNativeQuitAndInstall`.
 */
export class CustomUpdaterSetup extends UpdaterSetup {
  private customUpdater: CustomUpdaterPort | null | undefined

  /** `createCustomUpdater` returns null to keep a custom build's updater fully off; tests pass a fake. */
  constructor(
    private readonly createCustomUpdater: () => CustomUpdaterPort | null = createDefaultCustomUpdater
  ) {
    super()
  }

  override setupAutoUpdater(mainWindow: BrowserWindow | null, opts?: UpdaterSetupOptions): void {
    super.setupAutoUpdater(mainWindow, opts)
    this.startCustomUpdater()
  }

  override checkForUpdates(): void {
    if (this.customUpdater?.checkInBackground()) {
      return
    }
    super.checkForUpdates()
  }

  override checkForUpdatesFromMenu(options?: UpdateCheckOptions): void {
    if (this.customUpdater?.checkFromMenu(options)) {
      return
    }
    super.checkForUpdatesFromMenu(options)
  }

  override downloadUpdate(automatic = false): void {
    if (this.customUpdater?.download()) {
      return
    }
    super.downloadUpdate(automatic)
  }

  override quitAndInstall(
    trigger: UpdateInstallTrigger,
    isCurrentTeamRestart?: () => boolean
  ): QuitAndInstallAdmission {
    if (this.customUpdater?.quitAndInstall()) {
      return { accepted: true }
    }
    return super.quitAndInstall(trigger, isCurrentTeamRestart)
  }

  // A staged fork update swaps through Electron's native Squirrel. electron-updater is never loaded on a custom
  // build: with nothing staged this throws, and upstream's install catch restores the app and reports it.
  protected override invokeNativeQuitAndInstall(
    silent: boolean,
    supervisorOwnsRelaunch: boolean
  ): void {
    if (!isAutoUpdateDisabledForBuild()) {
      super.invokeNativeQuitAndInstall(silent, supervisorOwnsRelaunch)
      return
    }
    if (!this.customUpdater?.invokeNativeInstall()) {
      throw new Error('There is no staged update to install')
    }
  }

  // Upstream's own staging watch never runs on a custom build; the module's staging shows as `downloading`, and
  // Squirrel's update-downloaded then has to mark the installer ready so the install commits and arms the exit watchdog.
  private customStagingVersion(): string | null {
    const { status } = this.updater
    return status.current.state === 'downloading' ? status.current.version : null
  }

  private startCustomUpdater(): void {
    const { settings, available, status, handoff, macStaging, downloads, installs, installer } =
      this.updater
    if (settings.installMode !== 'interactive' || !isAutoUpdateDisabledForBuild()) {
      return
    }
    this.customUpdater ??= this.createCustomUpdater()
    this.customUpdater?.start({
      getCurrentStatus: () => status.current,
      hasInstallableDownloadedVersion: () => available.isInstallable(),
      getPendingInstallVersion: () => status.pendingInstallVersion(),
      getKnownReleaseUrl: () => available.releaseUrl ?? undefined,
      performQuitAndInstall: () => installs.install('manual'),
      commitStagedMacInstall: () => installer.commitStagedMacInstall(),
      finishMacStaging: () => macStaging.finish() ?? this.customStagingVersion(),
      failMacStaging: (error) => {
        macStaging.finish()
        abandonDeferredMacInstall()
        installer.failMacStaging(error)
      },
      isAwaitingMacStaging: () => installer.isAwaitingMacStaging(),
      shouldDeferMacQuitForInstall: () => settings.installMode === 'interactive',
      sendStatus: (next) => downloads.publishProgress(next),
      isInstalling: () => handoff.isAdmitted || isMacInstallRequested(),
      handleQuitAndInstallFailure: (error) => installer.recoverFromFailure(error)
    })
  }
}
