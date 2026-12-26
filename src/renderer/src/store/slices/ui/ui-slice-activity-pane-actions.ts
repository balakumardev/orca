import type { AppStoreSet } from '../../types'
import type { UISlice } from './ui-slice-contract'

/** Sidebar body and Activity pane state: Activity opens inside the sidebar, expanding it when folded. */
export function createActivityPanePreferenceActions(set: AppStoreSet): Partial<UISlice> {
  return {
    sidebarBody: 'workspaces',
    setSidebarBody: (body) => set({ sidebarBody: body }),
    activityPaneOpen: true,
    setActivityPaneOpen: (open) => set({ activityPaneOpen: open }),
    toggleActivityPane: () =>
      set((s) =>
        s.sidebarOpen
          ? { activityPaneOpen: !s.activityPaneOpen }
          : { sidebarOpen: true, activityPaneOpen: true }
      )
  }
}
