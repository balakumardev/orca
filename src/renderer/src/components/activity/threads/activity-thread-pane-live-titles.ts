import type { AppState } from '@/store/types'
import { parsePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import { resolveAgentRowPaneLiveTitle } from '../../dashboard/rows/agent-row-pane-live-title'
import { paneTitleForEntry, paneTitleForEvent } from './activity-thread-presentation'
import type { AgentPaneThread } from './activity-thread-types'

/**
 * The shared build titles a row from `tab.title`, which in a split tab belongs to the focused pane. Each row
 * reads its own pane's live title instead, the way the sidebar's agent rows do; unchanged rows keep identity.
 */
export function withPaneLiveTitles(
  threads: AgentPaneThread[],
  generatedTitlesEnabled: boolean,
  layouts: {
    terminalLayoutsByTabId: AppState['terminalLayoutsByTabId']
    runtimePaneTitlesByTabId: AppState['runtimePaneTitlesByTabId']
  }
): AgentPaneThread[] {
  let retitled: AgentPaneThread[] | null = null
  threads.forEach((thread, index) => {
    // Same pane lookup the build makes, so a row's title is the one the build would have given it.
    const separator = thread.paneKey.indexOf(':')
    const tabId = separator > 0 ? thread.paneKey.slice(0, separator) : ''
    const paneLiveTitle = resolveAgentRowPaneLiveTitle(
      layouts.terminalLayoutsByTabId[tabId],
      layouts.runtimePaneTitlesByTabId[tabId],
      parsePaneKey(thread.paneKey)?.leafId,
      undefined
    )
    // Same source as the build: the live turn names the row, else its newest event does.
    const paneTitle =
      thread.currentAgentEntry !== null
        ? paneTitleForEntry(
            thread.currentAgentEntry,
            thread.tab,
            generatedTitlesEnabled,
            paneLiveTitle
          )
        : thread.latestEvent !== null
          ? paneTitleForEvent(thread.latestEvent, generatedTitlesEnabled, paneLiveTitle)
          : thread.paneTitle
    if (paneTitle === thread.paneTitle) {
      return
    }
    retitled ??= [...threads]
    retitled[index] = { ...thread, paneTitle }
  })
  return retitled ?? threads
}
