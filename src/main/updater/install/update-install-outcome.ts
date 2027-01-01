import type { AppUpdateOutcome } from '#shared/telemetry/schemas/telemetry-app-event-schemas'
import type { UpdateInstallTrigger } from '../lifecycle/updater-state'

export function installOutcomeTrigger(trigger: UpdateInstallTrigger): AppUpdateOutcome['trigger'] {
  return trigger === 'team-policy' ? 'team' : trigger === 'automatic' ? 'background' : 'manual'
}
