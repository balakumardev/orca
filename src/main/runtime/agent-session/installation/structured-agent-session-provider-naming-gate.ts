import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { createStructuredAgentSessionProviderNaming } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-provider-naming'
import type { StructuredAgentSessionRuntimeDeps } from './structured-agent-session-runtime-contract'

type ProviderNaming = ReturnType<typeof createStructuredAgentSessionProviderNaming>

/** Read-only records stay unnamed; every other record queues provider naming. */
export function createStructuredAgentProviderNamingGate(
  deps: StructuredAgentSessionRuntimeDeps,
  providerNaming: ProviderNaming
): {
  isReadOnly: (sessionId: string) => boolean
  nameProvider: (record: AgentSessionRecord, inheritance?: boolean) => void
} {
  const isReadOnly = (sessionId: string): boolean =>
    (deps.readOnlySession?.(sessionId) ?? null) !== null
  const nameProvider = (record: AgentSessionRecord, inheritance = false): void => {
    if (!isReadOnly(record.sessionId)) {
      void providerNaming.push(record, inheritance)
    }
  }
  return { isReadOnly, nameProvider }
}
