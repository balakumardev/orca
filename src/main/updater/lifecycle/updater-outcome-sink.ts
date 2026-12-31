import type { AppUpdateOutcome } from '#shared/telemetry/schemas/telemetry-app-event-schemas'

type UpdaterOutcomeSink = (outcome: AppUpdateOutcome) => void
let updaterOutcomeSink: UpdaterOutcomeSink | null = null

export function setUpdaterOutcomeSink(sink: UpdaterOutcomeSink | null): void {
  updaterOutcomeSink = sink
}

export function recordUpdaterOutcome(outcome: AppUpdateOutcome): void {
  try {
    updaterOutcomeSink?.(outcome)
  } catch {
    // Telemetry failures must never interrupt update download, restart, or quit bookkeeping.
  }
}
