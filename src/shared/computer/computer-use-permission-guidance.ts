import type {
  ComputerUsePermissionState,
  ComputerUseScreenCaptureSubject
} from './computer-use-permissions-types'

const HELPER_NAME = 'Orca Computer Use'

function screenRecordingEntry(subject: ComputerUseScreenCaptureSubject | undefined): string {
  const details = [subject?.bundleId, subject?.teamId ? `team ${subject.teamId}` : null].filter(
    (detail): detail is string => Boolean(detail)
  )
  const name = `"${subject?.name ?? 'Orca'}"`
  return details.length > 0 ? `${name} (${details.join(', ')})` : name
}

// A toggle that is already on does nothing: macOS stores the code requirement when the row is created.
export function screenRecordingResetHint(
  subject: ComputerUseScreenCaptureSubject | undefined
): string {
  const command = subject?.bundleId
    ? ` or run \`tccutil reset ScreenCapture ${subject.bundleId}\``
    : ''
  return `If its toggle is already on, remove the entry in System Settings > Privacy & Security > Screen & System Audio Recording${command}, then grant again; choose Later if macOS offers Quit & Reopen.`
}

function screenRecordingStep(subject: ComputerUseScreenCaptureSubject | undefined): string {
  const enclosing =
    subject?.enclosingApp === false
      ? ''
      : ` macOS checks the app that contains ${HELPER_NAME}, not ${HELPER_NAME} itself.`
  return `Grant Screen Recording to ${screenRecordingEntry(subject)}, then retry get-app-state.${enclosing} ${screenRecordingResetHint(subject)}`
}

export function computerUsePermissionNextStep(
  permissions: ComputerUsePermissionState[],
  screenCaptureSubject?: ComputerUseScreenCaptureSubject
): string | null {
  const missing = permissions.find((permission) => permission.status !== 'granted')
  if (!missing) {
    return null
  }
  if (missing.id === 'screenshots') {
    return screenRecordingStep(screenCaptureSubject)
  }
  // Accessibility is judged against the helper's own entry.
  return `Grant Accessibility to ${HELPER_NAME}, then retry get-app-state.`
}
