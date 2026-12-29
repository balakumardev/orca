import type { NotificationSettings } from '../notifications/notification-settings-types'
import type { GlobalSettings } from '../settings/global-settings-types'
import type { TerminalCustomTheme } from '../terminal-themes/terminal-custom-themes'
import type { WorktreeCardProperty } from '../ui-chrome/ui-chrome-types'
import type { PersistedUIState } from './persisted-ui-state-types'

// Also read by NEW_PROFILE_COHORT_SEEDS: writers that run before first load must seed these same values.
export const FORK_COHORT_MANAGED_DEFAULTS = {
  experimentalAppRail: false,
  experimentalNewWorktreeCardStyle: false
} satisfies Partial<GlobalSettings>

// The fork's opinionated defaults for new profiles; a saved value always wins over these.
// tabAutoGenerateTitle stays upstream's: it names every Activity row after its tab, so split-pane agents become indistinguishable.
const FORK_SETTINGS_OVERRIDES = {
  ...FORK_COHORT_MANAGED_DEFAULTS,
  agentSkillSharingEnabled: true,
  appIcon: 'watercolor',
  defaultTuiAgent: 'claude',
  keepComputerAwakeWhileAgentsRun: true,
  keepScreenOn: true,
  mobileAutoRestoreFitMs: 60_000,
  refreshLocalBaseRefOnWorktreeCreate: true,
  showArtifactsButton: true,
  showSkillsButton: true,
  showMobileButton: false,
  sourceControlViewMode: 'tree',
  theme: 'dark',
  terminalThemeDark: 'custom:ghostty:black-metal-mayhem',
  terminalUseSeparateLightTheme: false
} satisfies Partial<GlobalSettings>

const FORK_NOTIFICATION_OVERRIDES = {
  terminalBell: true,
  customSoundId: 'two-tone'
} satisfies Partial<NotificationSettings>

const FORK_TERMINAL_CUSTOM_THEMES: readonly TerminalCustomTheme[] = [
  {
    id: 'ghostty:black-metal-mayhem',
    name: 'Black Metal (Mayhem)',
    source: 'ghostty',
    mode: 'dark',
    terminal: {
      foreground: '#c1c1c1',
      background: '#000000',
      cursor: '#c1c1c1',
      cursorAccent: '#8e8e8e',
      selectionBackground: '#c1c1c1',
      selectionForeground: '#000000',
      black: '#000000',
      red: '#5f8787',
      green: '#f3ecd4',
      yellow: '#eecc6c',
      blue: '#888888',
      magenta: '#999999',
      cyan: '#aaaaaa',
      white: '#c1c1c1',
      brightBlack: '#404040',
      brightRed: '#5f8787',
      brightGreen: '#f3ecd4',
      brightYellow: '#eecc6c',
      brightBlue: '#888888',
      brightMagenta: '#999999',
      brightCyan: '#aaaaaa',
      brightWhite: '#c1c1c1'
    },
    importedAt: '2026-11-08T05:55:18.930Z'
  }
]

const FORK_UI_OVERRIDES = {
  agentActivityDisplayMode: 'full',
  agentsCompactMode: false,
  agentsShowChildAgents: true,
  alwaysShowDefaultBranchWorkspace: false,
  sortBy: 'smart'
} satisfies Partial<PersistedUIState>

const FORK_STATUS_BAR_USAGE_TEMPLATE = '{provider} | {5h}:{5h.reset} | Week {7d}:{7d.reset} |'

export function applyForkDefaultSettings(upstream: GlobalSettings): GlobalSettings {
  return {
    ...upstream,
    ...FORK_SETTINGS_OVERRIDES,
    notifications: { ...upstream.notifications, ...FORK_NOTIFICATION_OVERRIDES }
  }
}

/** Profile defaults carry the fork's custom terminal theme; bare settings defaults stay upstream-shaped. */
export function applyForkTerminalThemeDefaults(settings: GlobalSettings): GlobalSettings {
  return { ...settings, terminalCustomThemes: structuredClone([...FORK_TERMINAL_CUSTOM_THEMES]) }
}

export function applyForkDefaultUIState(upstream: PersistedUIState): PersistedUIState {
  return {
    ...upstream,
    ...FORK_UI_OVERRIDES,
    worktreeCardProperties: withBranchAfterUnread(upstream.worktreeCardProperties),
    statusBarUsageFormat: {
      ...upstream.statusBarUsageFormat,
      template: FORK_STATUS_BAR_USAGE_TEMPLATE
    }
  }
}

function withBranchAfterUnread(
  properties: readonly WorktreeCardProperty[]
): WorktreeCardProperty[] {
  if (properties.includes('branch')) {
    return [...properties]
  }
  const insertAt = properties.indexOf('unread') + 1
  return [...properties.slice(0, insertAt), 'branch', ...properties.slice(insertAt)]
}
