import { markdownPlainText } from '#shared/markdown/markdown-plain-text'
import type { AgentPaneThread } from './activity-thread-types'
import { activityThreadRowCopy } from './activity-thread-presentation'

const plainMessagePreviewCache = new WeakMap<AgentPaneThread, string>()

export function activityThreadPlainMessagePreview(thread: AgentPaneThread): string {
  const cached = plainMessagePreviewCache.get(thread)
  if (cached !== undefined) {
    return cached
  }
  const { statusKind, statusLine } = activityThreadRowCopy(thread)
  const preview = statusKind === 'message' ? markdownPlainText(statusLine) : ''
  plainMessagePreviewCache.set(thread, preview)
  return preview
}
