import type { StructuredAgentSessionAtRestCommands } from '../options/structured-agent-session-at-rest-commands'
import type { StructuredAgentSessionAdapter as Adapter } from './structured-agent-session-adapter'
import type { StructuredAgentRegistry } from './structured-agent-registry'

export function createStructuredAgentSessionAtRestCommands(
  agents: () => StructuredAgentRegistry,
  adapters: () => Adapter[]
): StructuredAgentSessionAtRestCommands {
  return {
    read: (record) => agents().registration(record.provider)?.adapter.atRestCommands?.read(record),
    snapshot: (record) =>
      agents().registration(record.provider)?.adapter.atRestCommands?.snapshot?.(record) ?? {
        commandsPending: false
      },
    settled: async (record, budgetMs, independent) => {
      const source = agents().registration(record.provider)?.adapter.atRestCommands
      return source?.settled ? source.settled(record, budgetMs, independent) : source?.read(record)
    },
    onChange: (listener) => {
      const stops = adapters().flatMap((adapter) =>
        adapter.atRestCommands ? [adapter.atRestCommands.onChange(listener)] : []
      )
      return () => stops.forEach((stop) => stop())
    }
  }
}
