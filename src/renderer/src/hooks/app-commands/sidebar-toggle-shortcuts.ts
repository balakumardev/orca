import type { KeybindingActionId } from '../../../../shared/keybindings/types'
import {
  DEFERRED_APP_ACTIONS_NO_PLUGINS,
  DEFERRED_APP_ACTIONS_WITH_PLUGINS,
  dispatchLazyAppActions
} from './global-keybinding-fast-path'

/** Sidebar panel toggles claim their chord before the generic app shortcuts below. */
const SIDEBAR_TOGGLES = ['sidebar.childWorkspaces.toggle', 'sidebar.activity.toggle'] as const

/** Sidebar toggles and deferred actions run before the remaining built-in shortcuts. */
export function dispatchPreShortcutActions(
  key: string | undefined,
  matchAction: (actionId: KeybindingActionId) => boolean,
  buildHandlers: () => ReadonlyMap<KeybindingActionId, () => boolean>
): boolean {
  if (dispatchLazyAppActions(SIDEBAR_TOGGLES, matchAction, buildHandlers)) {
    return true
  }
  const deferredActions =
    key !== 'Dead' ? DEFERRED_APP_ACTIONS_WITH_PLUGINS : DEFERRED_APP_ACTIONS_NO_PLUGINS
  return dispatchLazyAppActions(deferredActions, matchAction, buildHandlers)
}
