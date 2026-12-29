import { isProjectsSectionCollapsedInSidebar } from '@/lib/workspace/sidebar-visibility/projects-fold-reveal-guard'
import type { AppState } from '@/store/types'

type ProjectsFoldState = Pick<
  AppState,
  'settings' | 'orcaProfileAuthStatus' | 'sidebarBody' | 'collapsedGroups'
>

// Mirrors sidebar/index.tsx `projectsCollapsed`: the Projects fold only shows while Bots is shown.
export function isProjectsSectionFolded(state: ProjectsFoldState): boolean {
  return isProjectsSectionCollapsedInSidebar(state)
}

// An Activity click must not unfold a Projects list the user folded: spread this into the activation options.
export function keepFoldedProjectsClosed(state: ProjectsFoldState): { revealInSidebar?: false } {
  return isProjectsSectionFolded(state) ? { revealInSidebar: false } : {}
}
