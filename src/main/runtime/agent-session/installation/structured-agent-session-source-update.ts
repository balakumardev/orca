import type { InstalledRuntime } from './structured-agent-session-runtime-teardown'
import { assertSourceUpdateSessionStartAllowed } from '../../../updater/custom/source-update-session-admission'
import { pending as hasPendingChatWork } from '../../../updater/custom/source-update-chat-work'

type ProcessState = { stopping: unknown; installing: unknown }

let readProcessState: () => ProcessState = () => ({ stopping: null, installing: null })
let installed: { promise: unknown; runtime: InstalledRuntime } | null = null

/** The runtime module registers how to read its install/stop slots for source-update checks. */
export function registerStructuredAgentSessionProcessState(read: () => ProcessState): void {
  readProcessState = read
}

/** Provider acquisition also checks this gate when reusing an already-installed host. */
export function assertStructuredAgentSessionStartAllowed(): void {
  assertSourceUpdateSessionStartAllowed()
}

/** Records the runtime of a resolved install so source-update checks know it is idle. */
export function recordStructuredAgentSessionInstalled(
  pending: unknown,
  runtime: InstalledRuntime
): InstalledRuntime {
  if (readProcessState().installing === pending) {
    installed = { promise: pending, runtime }
  }
  return runtime
}

/** A resolved install promise is not work; an empty host is safe while provider starts are fenced. */
export function hasStructuredAgentSessionProcesses(): boolean {
  const { stopping, installing } = readProcessState()
  return (
    stopping !== null ||
    hasPendingChatWork() ||
    (installing !== null && installed?.promise !== installing) ||
    (installed !== null &&
      installed.promise === installing &&
      installed.runtime.hasSourceUpdateWork?.() !== false)
  )
}
