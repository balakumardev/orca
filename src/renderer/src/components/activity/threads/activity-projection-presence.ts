import type { activityEventsArgsFromStoreData } from './use-agent-pane-thread-store-data'
import type { AllAgentPaneThreadsStoreData } from './use-agent-pane-thread-store-data'

/** Presence outranks a restored status only through the builder's own presence pass. */
export function withActivityPresence(
  args: ReturnType<typeof activityEventsArgsFromStoreData>,
  storeData: AllAgentPaneThreadsStoreData
) {
  return { ...args, ...storeData.presence }
}
