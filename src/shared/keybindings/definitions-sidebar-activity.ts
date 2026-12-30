import type { KeybindingDefinition } from './types'
import { platformBindings } from './definitions-support'

/** Fork sidebar-layout shortcut for cycling and toggling the Activity pane in the stacked sidebar. */
export const SIDEBAR_ACTIVITY_KEYBINDINGS: readonly KeybindingDefinition[] = [
  {
    id: 'sidebar.activity.previousAgent',
    title: 'Previous agent in Activity',
    group: 'Agents',
    scope: 'global',
    searchKeywords: ['shortcut', 'sidebar', 'activity', 'agent', 'agents', 'previous', 'cycle'],
    // Why: allowInTerminal keeps Activity navigation working from a focused agent terminal in terminal-first mode.
    defaultBindings: platformBindings(['Mod+Shift+Semicolon']),
    allowInTerminal: true
  },
  {
    id: 'sidebar.activity.nextAgent',
    title: 'Next agent in Activity',
    group: 'Agents',
    scope: 'global',
    searchKeywords: ['shortcut', 'sidebar', 'activity', 'agent', 'agents', 'next', 'cycle'],
    defaultBindings: platformBindings(['Mod+Shift+Quote']),
    allowInTerminal: true
  },
  {
    id: 'sidebar.activity.toggle',
    title: 'Toggle Activity view',
    group: 'Agents',
    scope: 'global',
    searchKeywords: [
      'shortcut',
      'sidebar',
      'activity',
      'agent',
      'agents',
      'view',
      'toggle',
      'bell'
    ],
    defaultBindings: platformBindings(['Mod+Shift+L']),
    allowInTerminal: true
  }
]
