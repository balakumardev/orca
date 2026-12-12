export type ComputerUsePermissionId = 'accessibility' | 'screenshots'

export type ComputerUsePermissionStatus = 'granted' | 'not-granted' | 'unsupported'

export type ComputerUsePermissionState = {
  id: ComputerUsePermissionId
  status: ComputerUsePermissionStatus
}

// The app a Screen Recording hint points at: the one enclosing the helper (measured on macOS 27.2 only).
export type ComputerUseScreenCaptureSubject = {
  name: string
  bundleId?: string | null
  teamId?: string | null
  // The helper's own bundle id when it is nested in the app above.
  helperBundleId?: string | null
  // False when the helper is not nested in an app, so it is its own subject.
  enclosingApp: boolean
}

export type ComputerUsePermissionStatusResult = {
  platform: NodeJS.Platform
  helperAppPath: string | null
  helperUnavailableReason: string | null
  permissions: ComputerUsePermissionState[]
  // Absent from helpers that predate it.
  screenCaptureSubject?: ComputerUseScreenCaptureSubject
  // macOS reports Accessibility as untrusted behind the lock screen, so a denial read while locked says nothing.
  sessionLocked?: boolean
}

export type ComputerUsePermissionSetupResult = {
  platform: NodeJS.Platform
  helperAppPath: string | null
  permissionId?: ComputerUsePermissionId
  openedSettings: boolean
  // True when a helper launched, is showing for a newer request, or is queued; older clients only read this.
  launchedHelper: boolean
  // Queued for when the 5s setup window reopens; a newer request or a reset may replace it.
  launchQueued?: boolean
  permissions?: ComputerUsePermissionState[]
  nextStep?: string | null
}

export type ComputerUsePermissionResetResult = ComputerUsePermissionStatusResult & {
  bundleId: string | null
}
