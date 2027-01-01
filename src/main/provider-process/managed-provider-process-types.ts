import type { ProviderInputAtExit } from './provider-child'
import type { DescendantTreeVerdict } from '../pty/process-retirement/pty-descendant-exit-verification'
import type { ProviderSpawnAbsence } from './provider-executable-missing'
import type { ProviderRelayFailure } from '../daemon/protocol/daemon-provider-relay-protocol'
import type {
  ProviderProcessCloseOptions,
  ProviderProcessClosePolicy,
  ProviderProcessCloseResult,
  ProviderProcessTree
} from './provider-process-close'
import type { ProviderSupervisorLifetime } from './provider-process-supervisor'
import type { ProviderDetachedJobs } from './provider-detached-jobs'
import type { ProviderProcessSpawner } from './provider-process-spawn'
import type { ProviderProcessTeardownVerdict } from './provider-process-teardown'
import type { ProviderChild } from './provider-child'

export type ProviderRelayStopReason =
  | ProviderRelayFailure
  | 'idle-stopped'
  | 'cap-stopped'
  | 'closed'

export type ProviderProcessExit = {
  code: number | null
  signal: NodeJS.Signals | null
  processless: boolean
  /** Root absence is known independently of the missing CLI wait status. */
  outcomeLost?: true
  /** The CLI's native owner ended without reporting it, as when both are killed from outside Orca. */
  ownerLost?: true
  /** State of the CLI's input pipe when a real exit status arrived, or if watcher loss ended it. */
  inputAtExit?: ProviderInputAtExit
  /** Why the terminal daemon stopped a relayed agent itself; absent for the agent's own exit. */
  relayStop?: ProviderRelayStopReason
}

export type ManagedProviderProcessOptions = {
  site: string
  /** Defaults to the root-only policy; only a provider with its own reaper overrides it. */
  policy?: (supervised: boolean) => ProviderProcessClosePolicy
  spawnImpl?: ProviderProcessSpawner
  /** False keeps the launch in this app even where the agent host is available. */
  allowHost?: boolean
  /** False starts the owner without the installed systemd scope. */
  useOwnerScope?: boolean
  /** Native owner path for a host without the app's resources (the terminal daemon). */
  ownerExecutable?: string
  platform?: NodeJS.Platform
  inheritedEnv?: NodeJS.ProcessEnv
  /** Defaults to accepting root exit or delivered writer termination without descendant proof. */
  acceptClose?: (result: ProviderProcessCloseResult) => boolean
  /** Defaults to `session`; a one-shot's stdin end completes its request instead of stopping it. */
  lifetime?: ProviderSupervisorLifetime
  onOutput?: () => void
  /** Each stderr line, `cut` past `stderrLineMaxChars`; true withholds it from the tail. */
  onStderrLine?: (line: string, cut: boolean) => boolean
  /** Classification prefix cap; independent of the retained stderr tail size. */
  stderrLineMaxChars?: number
}

export type ManagedProviderProcess = {
  child: ProviderChild
  supervised: boolean
  /** The spawn failed before a process existed: absence is proven, but no exit was observed. */
  readonly processless: boolean
  /** `exited` proves absence, including processless spawn or group cleanup with lost outcome. */
  readonly rootVerdict: DescendantTreeVerdict
  /** A real CLI exit status was observed; absence or a processless spawn is not an outcome. */
  readonly rootExitObserved: boolean
  /** Retained close evidence on this handle; a late root event keeps its earlier diagnostic. */
  readonly lastCloseResult: ProviderProcessCloseResult | null
  /** First exit observation, including processless spawn failure; null before either is observed. */
  readonly exitStatus: ProviderProcessExit | null
  readonly exitPromise: Promise<void>
  /** Direct or supervisor-reported ENOENT for the provider executable. */
  readonly executableMissing: boolean
  /** What that ENOENT proves absent; the working folder, not the CLI, when the cwd is gone. */
  readonly spawnAbsence: ProviderSpawnAbsence | null
  /** The last 8 KiB of stderr, which the managed process drains so the child never blocks on it. */
  stderrTail(): string
  /** Stops stderr capture after retirement while leaving an inherited pipe open and draining. */
  detachStderr?: () => void
  /** Jobs the agent's tools left running on their own, which a close would end. */
  detachedJobs?: () => Promise<ProviderDetachedJobs>
  onExit(listener: (exit: ProviderProcessExit) => void): void
  terminateTree(): Promise<ProviderProcessTeardownVerdict>
  /** A close joining one already in flight shares that close's grace. */
  close(
    tree?: ProviderProcessTree,
    options?: ProviderProcessCloseOptions
  ): Promise<ProviderProcessCloseResult>
  /** Writer retirement can finish while explicitly stricter tree cleanup remains retryable. */
  closeWriter(
    tree: ProviderProcessTree,
    options?: ProviderProcessCloseOptions
  ): Promise<ProviderProcessCloseResult>
}
