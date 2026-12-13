import { selectBotsEnabled } from '@/lib/bots-enabled'
import { PROJECTS_SECTION_GROUP_KEY } from '../../../../../shared/sidebar-list/sections/group-keys'
import type { AppState } from '@/store/types'

type ProjectsFoldState = Pick<
  AppState,
  'settings' | 'orcaProfileAuthStatus' | 'sidebarBody' | 'collapsedGroups'
>

// Mirrors sidebar/index.tsx `projectsCollapsed`: the Projects fold only shows while Bots is shown.
export function isProjectsSectionFolded(state: ProjectsFoldState): boolean {
  return (
    state.sidebarBody !== 'agents' &&
    selectBotsEnabled(state) &&
    state.collapsedGroups.has(PROJECTS_SECTION_GROUP_KEY)
  )
}

// An Activity click must not unfold a Projects list the user folded: spread this into the activation options.
export function keepFoldedProjectsClosed(state: ProjectsFoldState): { revealInSidebar?: false } {
  return isProjectsSectionFolded(state) ? { revealInSidebar: false } : {}
}
