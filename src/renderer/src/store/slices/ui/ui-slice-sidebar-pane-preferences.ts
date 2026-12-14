import type { UISlice, UISliceSet } from './ui-slice-contract'

/** Sidebar body and Activity pane preference state for the UI slice. */
export function createSidebarPanePreferenceActions(set: UISliceSet): Partial<UISlice> {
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
