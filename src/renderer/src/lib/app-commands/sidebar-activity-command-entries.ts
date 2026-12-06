import type { KeybindingActionId } from '../../../../shared/keybindings/types'
import { useAppStore } from '../../store/index'

type SidebarActivityCommandDeps = {
  claim: (actionId: KeybindingActionId, run: () => void) => boolean
  revealRightSidebarTab: (actionId: KeybindingActionId, tab: 'checks') => boolean
}

/** The fork's Activity toggle command, plus the adjacent one-line Checks entry kept with it. */
export function createSidebarActivityCommandEntries({
  claim,
  revealRightSidebarTab
}: SidebarActivityCommandDeps): [KeybindingActionId, () => boolean][] {
  return [
    [
      'sidebar.activity.toggle',
      () => claim('sidebar.activity.toggle', () => useAppStore.getState().toggleActivityPane())
    ],
    ['sidebar.checks.toggle', () => revealRightSidebarTab('sidebar.checks.toggle', 'checks')]
  ]
}
