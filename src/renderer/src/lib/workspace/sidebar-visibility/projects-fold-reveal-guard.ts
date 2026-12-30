import { selectBotsEnabled } from '@/lib/bots-enabled'
import { isSecondaryAppWindow } from '@/lib/workspace/ownership/window-ownership-client'
import type { PendingSidebarWorktreeReveal } from '@/store/slices/ui/ui-slice-contract-core'
import type { AppState } from '@/store/types'
import { PROJECTS_SECTION_GROUP_KEY } from '#shared/sidebar-list/sections/group-keys'

export type ProjectsFoldVisibilityState = {
  settings: AppState['settings']
  orcaProfileAuthStatus?: AppState['orcaProfileAuthStatus']
  sidebarBody: AppState['sidebarBody']
  collapsedGroups: ReadonlySet<string>
}

/** Mirrors sidebar/index.tsx `projectsCollapsed` so reveals and filters agree on whether Projects is folded. */
export function isProjectsSectionCollapsedInSidebar(state: ProjectsFoldVisibilityState): boolean {
  if (state.sidebarBody === 'agents') {
    return false
  }
  const hasFoldKey = state.collapsedGroups.has(PROJECTS_SECTION_GROUP_KEY)
  if (isSecondaryAppWindow()) {
    return hasFoldKey
  }
  const bots =
    selectBotsEnabled({
      settings: state.settings,
      orcaProfileAuthStatus: state.orcaProfileAuthStatus ?? null
    }) && state.settings?.showBotsSection !== false
  const threads = state.settings?.showThreadsSection === true
  const projectsShown = state.settings?.showProjectsSection !== false || (!bots && !threads)
  return !projectsShown || (bots && hasFoldKey)
}

/**
 * In the fork's stacked sidebar, Activity sits below Workspaces while sidebarBody stays 'workspaces'.
 * Incidental worktree activations (Cmd+J, notifications, tab/chat opens, back/forward, etc.) must not
 * unfold a Projects section the user folded — only explicit sidebar-reveal actions (Reveal current,
 * Rename, Pin, Send-to-agent target mode) pass highlight, beginRename or unfoldSection.
 */
export function shouldSkipRevealForFoldedProjects(
  collapsedGroups: ReadonlySet<string>,
  request: PendingSidebarWorktreeReveal,
  state?: ProjectsFoldVisibilityState
): boolean {
  const isFolded = state
    ? isProjectsSectionCollapsedInSidebar({ ...state, collapsedGroups })
    : collapsedGroups.has(PROJECTS_SECTION_GROUP_KEY)
  if (!isFolded) {
    return false
  }
  return (
    request.highlight !== true && request.beginRename !== true && request.unfoldSection !== true
  )
}
