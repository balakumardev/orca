import type { ProviderInputAtExit } from './provider-child'
import type { ProviderRelayFailure } from '../daemon/protocol/daemon-provider-relay-protocol'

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
