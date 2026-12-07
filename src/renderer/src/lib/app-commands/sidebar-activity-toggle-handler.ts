import { useAppStore } from '../../store/index'
import type { KeybindingActionId } from '../../../../shared/keybindings/types'

type ClaimShortcut = (actionId: KeybindingActionId, run: () => void) => boolean

/** Fork: Activity is a stacked pane of the workspace sidebar, so the chord toggles it in place. */
export function createSidebarActivityToggleHandler(claim: ClaimShortcut): () => boolean {
  return () => claim('sidebar.activity.toggle', () => useAppStore.getState().toggleActivityPane())
}
