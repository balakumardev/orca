import { describe, expect, it } from 'vitest'
import { PROJECTS_SECTION_GROUP_KEY } from '#shared/sidebar-list/sections/group-keys'
import { getDefaultSettings } from '#shared/orca-profiles/constants'
import {
  shouldSkipRevealForFoldedProjects,
  type ProjectsFoldVisibilityState
} from './projects-fold-reveal-guard'

const foldedState: ProjectsFoldVisibilityState = {
  settings: {
    ...getDefaultSettings('/tmp'),
    botsEnabled: true,
    showBotsSection: true,
    showProjectsSection: true,
    showThreadsSection: false
  },
  orcaProfileAuthStatus: null,
  sidebarBody: 'workspaces',
  collapsedGroups: new Set([PROJECTS_SECTION_GROUP_KEY])
}

describe('shouldSkipRevealForFoldedProjects', () => {
  it('skips incidental workspace reveals (Cmd+J, notifications, tab opens) when Projects is folded', () => {
    expect(
      shouldSkipRevealForFoldedProjects(
        foldedState.collapsedGroups,
        { worktreeId: 'wt-1', behavior: 'smooth' },
        foldedState
      )
    ).toBe(true)
  })

  it('allows explicit highlight and rename reveals to unfold Projects', () => {
    expect(
      shouldSkipRevealForFoldedProjects(
        foldedState.collapsedGroups,
        { worktreeId: 'wt-1', behavior: 'smooth', highlight: true },
        foldedState
      )
    ).toBe(false)
    expect(
      shouldSkipRevealForFoldedProjects(
        foldedState.collapsedGroups,
        { worktreeId: 'wt-1', behavior: 'smooth', beginRename: true },
        foldedState
      )
    ).toBe(false)
  })

  it('does not skip reveals when Projects is expanded', () => {
    const expanded = new Set<string>()
    expect(
      shouldSkipRevealForFoldedProjects(
        expanded,
        { worktreeId: 'wt-1', behavior: 'smooth' },
        { ...foldedState, collapsedGroups: expanded }
      )
    ).toBe(false)
  })
})
