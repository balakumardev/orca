import type { ProviderChild } from './provider-child'
import { managedProviderSourceUpdate } from './managed-provider-source-update'
import { spawnProviderProcess, type ProviderProcessSpawner } from './provider-process-spawn'
import type { ProviderSpawnSpec } from './provider-process-supervisor'

/** Keep spawn implementation and owner-scope flags off the long-lived handle's entry point. */
export function launchManagedProviderChild(
  spec: ProviderSpawnSpec,
  spawnImpl: ProviderProcessSpawner | undefined,
  allowHost: boolean | undefined,
  useOwnerScope: boolean | undefined
): ProviderChild {
  // Independent rename/copy/probe children also start outside the Chat router's acquisition path.
  managedProviderSourceUpdate.assertStartAllowed()
  return spawnProviderProcess(spec, spawnImpl, allowHost, useOwnerScope)
}
