import { buildActivityEvents } from '../events/activity-event-builder'
import type { ActivityEventBuildCache } from '../events/activity-event-build-cache'
import type { StructuredChatTabNames } from '@/runtime/native-chat/naming/structured-chat-tab-name'
import {
  activityEventsArgsFromStoreData,
  type AllAgentPaneThreadsStoreData
} from './use-agent-pane-thread-store-data'

/** Builds activity events with terminal/native presence ahead of restored statuses. */
export function buildActivityEventsWithPresence(
  storeData: AllAgentPaneThreadsStoreData,
  chatNames: StructuredChatTabNames,
  cache: ActivityEventBuildCache
): ReturnType<typeof buildActivityEvents> {
  return buildActivityEvents(
    {
      ...activityEventsArgsFromStoreData(storeData, chatNames, Date.now()),
      // Presence outranks a restored status only through the builder's own presence pass.
      ...storeData.presence
    },
    cache
  )
}
