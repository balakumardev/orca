import { canShowRightSidebarForView } from '@/components/right-sidebar/visibility/right-sidebar-visibility'
import type { KeybindingActionId } from '../../../../shared/keybindings/types'
import type { ActiveRightSidebarTab } from '../../../../shared/ui-chrome/ui-chrome-types'

/** The slice of the shortcut actions the right-sidebar toggles drive. */
type RightSidebarToggleActions = {
  setRightSidebarOpen: (open: boolean) => void
  setRightSidebarTab: (tab: ActiveRightSidebarTab) => void
  showRightSidebarFiles: () => void
  showRightSidebarSearch: () => void
  toggleRightSidebar: () => void
}

type RightSidebarToggleHandlerInput = {
  activeView: Parameters<typeof canShowRightSidebarForView>[0]
  canRevealRightSidebar: boolean
  actions: RightSidebarToggleActions
  claim: (actionId: KeybindingActionId, run: () => void) => boolean
}

/** Shortcut handlers that open the right sidebar on a tab; split out to keep the command map a readable size. */
export function createRightSidebarToggleCommandHandlers({
  activeView,
  canRevealRightSidebar,
  actions,
  claim
}: RightSidebarToggleHandlerInput): [KeybindingActionId, () => boolean][] {
  const revealRightSidebarTab = (
    actionId: KeybindingActionId,
    tab: ActiveRightSidebarTab
  ): boolean =>
    canRevealRightSidebar
      ? claim(actionId, () => {
          actions.setRightSidebarTab(tab)
          actions.setRightSidebarOpen(true)
        })
      : false

  return [
    [
      'sidebar.right.toggle',
      () =>
        canShowRightSidebarForView(activeView)
          ? claim('sidebar.right.toggle', () => actions.toggleRightSidebar())
          : false
    ],
    [
      'sidebar.explorer.toggle',
      () =>
        canRevealRightSidebar
          ? claim('sidebar.explorer.toggle', () => actions.showRightSidebarFiles())
          : false
    ],
    [
      'sidebar.search.toggle',
      () =>
        canRevealRightSidebar
          ? claim('sidebar.search.toggle', () => actions.showRightSidebarSearch())
          : false
    ],
    [
      'sidebar.sourceControl.toggle',
      () =>
        // Why: the terminal's own find bar owns this chord while it is open.
        document.querySelector('[data-terminal-search-root]')
          ? false
          : revealRightSidebarTab('sidebar.sourceControl.toggle', 'source-control')
    ],
    ['sidebar.checks.toggle', () => revealRightSidebarTab('sidebar.checks.toggle', 'checks')],
    ['sidebar.ports.toggle', () => revealRightSidebarTab('sidebar.ports.toggle', 'ports')]
  ]
}
