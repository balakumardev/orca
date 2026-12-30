import { bindAtRestCommandContexts } from '../../../native-chat/agent-session-wire/options/at-rest-command-context'
import type { StructuredAgentRegistry } from '../../../native-chat/agent-session-wire/providers/structured-agent-registry'
import type { StructuredAgentAdapterContext } from './structured-agent-runtime-registration-types'
import { createCustomAcpRuntimeRegistration } from './structured-agent-runtime-registrations'
import type { STRUCTURED_AGENT_RUNTIME_REGISTRATIONS } from './structured-agent-runtime-registrations'
import { customAcpRegistryEntries } from '../../../acp/launch/custom-acp-launch-registry'

export type StructuredAdapterInstance = ReturnType<
  (typeof STRUCTURED_AGENT_RUNTIME_REGISTRATIONS)[number]['createAdapter']
>

export function createDynamicCustomAcpAdapterPool(
  agents: StructuredAgentRegistry,
  context: StructuredAgentAdapterContext
) {
  const entries = new Map<
    string,
    {
      signature: string
      launchSignature: string
      adapter: StructuredAdapterInstance
      unbindCommands?: () => void
    }
  >()
  // Keep replaced or removed adapters alive until host shutdown so in-flight turns finish cleanly.
  const retired = new Set<StructuredAdapterInstance>()
  const retireAdapter = (adapter: StructuredAdapterInstance): void => {
    retired.add(adapter)
    void adapter.atRestCommands?.closeAll?.().catch(() => {})
  }
  const sync = (bindCommands: boolean): void => {
    const nextEntries = customAcpRegistryEntries()
    const nextIds = new Set(nextEntries.map((entry) => entry.config.id))
    for (const [agent, existing] of entries.entries()) {
      if (!nextIds.has(agent)) {
        existing.unbindCommands?.()
        agents.deleteDynamic(agent)
        entries.delete(agent)
        retireAdapter(existing.adapter)
      }
    }
    for (const entry of nextEntries) {
      const existing = entries.get(entry.config.id)
      if (existing && existing.signature === entry.signature) {
        continue
      }
      const runtimeRegistration = createCustomAcpRuntimeRegistration(entry.spec)
      if (existing && existing.launchSignature === entry.launchSignature) {
        agents.setDynamic({ definition: runtimeRegistration.definition, adapter: existing.adapter })
        existing.signature = entry.signature
        continue
      }
      if (existing) {
        existing.unbindCommands?.()
        retireAdapter(existing.adapter)
      }
      const createdAdapter = runtimeRegistration.createAdapter(context)
      agents.setDynamic({ definition: runtimeRegistration.definition, adapter: createdAdapter })
      entries.set(entry.config.id, {
        signature: entry.signature,
        launchSignature: entry.launchSignature,
        adapter: createdAdapter,
        ...(bindCommands
          ? { unbindCommands: bindAtRestCommandContexts([createdAdapter.atRestCommands]) }
          : {})
      })
    }
  }
  return {
    sync,
    activeAdapters: (): StructuredAdapterInstance[] => [...entries.values()].map((e) => e.adapter),
    retiredAdapters: (): StructuredAdapterInstance[] => [...retired],
    adapters: (): StructuredAdapterInstance[] => [
      ...[...entries.values()].map((e) => e.adapter),
      ...retired
    ],
    unbindAllCommands: (): void => {
      for (const entry of entries.values()) {
        entry.unbindCommands?.()
      }
    }
  }
}
