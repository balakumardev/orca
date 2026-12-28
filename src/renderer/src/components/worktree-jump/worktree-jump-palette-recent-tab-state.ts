import type { AppState } from '@/store/types'
import {
  makeGroup,
  makeTerminalTab,
  makeUnifiedTab,
  makeWorktree
} from './worktree-jump-palette-test-fixtures'

export function makeRecentTabState(overrides: Partial<AppState> = {}): Partial<AppState> {
  const alpha = makeWorktree('wt-alpha', 'Alpha workspace')
  const beta = makeWorktree('wt-beta', 'Beta workspace')
  return {
    worktreesByRepo: { 'repo-1': [alpha, beta] },
    showSleepingWorkspaces: true,
    ptyIdsByTabId: {
      'term-alpha': ['pty-term-alpha'],
      'term-beta': ['pty-term-beta']
    },
    tabsByWorktree: {
      'wt-alpha': [makeTerminalTab('term-alpha', 'wt-alpha', 'Alpha chat')],
      'wt-beta': [makeTerminalTab('term-beta', 'wt-beta', 'Beta chat')]
    },
    unifiedTabsByWorktree: {
      'wt-alpha': [makeUnifiedTab('tab-alpha', 'wt-alpha', 'term-alpha', 'Alpha chat')],
      'wt-beta': [makeUnifiedTab('tab-beta', 'wt-beta', 'term-beta', 'Beta chat')]
    },
    groupsByWorktree: {
      'wt-alpha': [makeGroup('wt-alpha', ['tab-alpha'])],
      'wt-beta': [makeGroup('wt-beta', ['tab-beta'])]
    },
    activeGroupIdByWorktree: {
      'wt-alpha': 'group-wt-alpha',
      'wt-beta': 'group-wt-beta'
    },
    ...overrides
  }
}
