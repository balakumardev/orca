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
// Both entries are named: which one macOS consults was measured on one macOS version only.
export function screenRecordingResetHint(
  subject: ComputerUseScreenCaptureSubject | undefined
): string {
  const commands = [subject?.bundleId, subject?.helperBundleId]
    .filter((id): id is string => Boolean(id))
    .map((id) => `\`tccutil reset ScreenCapture ${id}\``)
  const command = commands.length > 0 ? ` or run ${commands.join(' and ')}` : ''
  const name = `"${subject?.name ?? 'Orca'}"`
  const entries = subject?.enclosingApp === false ? name : `${name} and "${HELPER_NAME}"`
  return `If it stays not granted although the toggle is on, remove ${entries} from the list in System Settings > Privacy & Security > Screen & System Audio Recording (a toggle does nothing: macOS stores the code requirement when the row is created)${command}, then grant again. Choose Later on Quit & Reopen.`
}

function screenRecordingStep(subject: ComputerUseScreenCaptureSubject | undefined): string {
  const alsoHelper = subject?.enclosingApp === false ? '' : ` and to "${HELPER_NAME}"`
  return `Grant Screen Recording to ${screenRecordingEntry(subject)}${alsoHelper}, then retry get-app-state. ${screenRecordingResetHint(subject)}`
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
