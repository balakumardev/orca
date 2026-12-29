import { showsThreadListOnly } from '#shared/settings/unified-sidebar-view'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import { useTranslate } from '@/i18n/use-translate'
import { SidebarHeaderActions } from './sidebar-header-actions'
import { cancelPendingProjectsReveal } from '../worktree-list/navigation/pending-reveal-inputs'
import { SidebarSectionHeader } from '../SidebarSectionHeader'
import { PROJECTS_SECTION_GROUP_KEY } from '../../../../../shared/sidebar-list/sections/group-keys'

type SidebarHeaderProps = {
  /** Rail on: Activity opens from the rail, so the header is titled Activity while it shows. */
  activityInbox?: boolean
  onWorkspaceBoardMenuOpenChange: (open: boolean) => void
  activityOptionsTarget?: React.Ref<HTMLDivElement>
  /** Rail on: Activity portals its row count here, after the title. */
  activityCountTarget?: React.Ref<HTMLSpanElement>
  /** Rail on: the Activity badge portals here; no bell is rendered when unused. */
  activityBadgeTarget?: React.Ref<HTMLSpanElement>
  /** Only with Bots present in main, or in popped-out windows where the header stays visible when folded. */
  collapsible?: boolean
  /** Enables dragging to reorder top-level sections; defaults to `collapsible`. */
  reorderable?: boolean
  /** Omit top margin when sitting directly under a popped-out window toolbar. */
  flushTop?: boolean
  projectsCollapseTarget?: React.Ref<HTMLDivElement>
  /** True inside a project window: fixes + creation to this project. */
  projectScoped?: boolean
  /** True inside a popped-out workspace or project window: hides app-wide controls (Activity bell, Add project). */
  windowScoped?: boolean
  /** Renders only the Activity bell, for the inline search-row accessory. */
  activityOnly?: boolean
  /** Keeps the Activity bell out of the header when it lives next to search instead. */
  hideActivityBell?: boolean
  /** Lets the Activity tooltip show the row count beside its label. */
  activityTooltipTarget?: React.Ref<HTMLSpanElement>
}

const SidebarHeader = React.memo(function SidebarHeader({
  activityInbox = false,
  onWorkspaceBoardMenuOpenChange,
  activityOptionsTarget,
  activityCountTarget,
  collapsible = false,
  reorderable,
  flushTop = false,
  projectsCollapseTarget,
  projectScoped = false,
  windowScoped = false
}: SidebarHeaderProps) {
  const t = useTranslate()
  // Subscribe this memoized header to locale changes before using translate().
  useTranslation()
  const scopedWindow = projectScoped || windowScoped
  const sidebarBody = useAppStoreKey('sidebarBody', (sidebarBody) =>
    scopedWindow ? 'workspaces' : (sidebarBody ?? 'workspaces')
  )
  const groupBy = useAppStoreKey('groupBy')
  const unified = useAppStoreKey(
    'settings',
    (settings) => !scopedWindow && settings?.experimentalUnifiedSidebar === true
  )
  const threadListOnly = useAppStoreKey(
    'settings',
    (settings) => !scopedWindow && showsThreadListOnly(settings)
  )
  const projectsCollapsed = useAppStoreKey(
    'collapsedGroups',
    (collapsedGroups) => collapsible && collapsedGroups.has(PROJECTS_SECTION_GROUP_KEY)
  )
  const toggleCollapsedGroup = appStoreActions.toggleCollapsedGroup
  const agentsViewActive = (!unified || activityInbox) && sidebarBody === 'agents'
  const inboxShowing = !scopedWindow && activityInbox && agentsViewActive
  const sidebarTitle = inboxShowing
    ? t('appRail.activity', 'Activity')
    : threadListOnly
      ? t('threads.title', 'Threads')
      : scopedWindow && groupBy !== 'repo'
        ? t('dashboard.sidebar.workspaces', 'Workspaces')
        : t('dashboard.sidebar.projects', 'Projects')

  const fold = collapsible
    ? {
        collapsed: projectsCollapsed,
        label: projectsCollapsed
          ? t('sidebar.projectsSection.expand', 'Expand {{title}}', { title: sidebarTitle })
          : t('sidebar.projectsSection.collapse', 'Collapse {{title}}', {
              title: sidebarTitle
            }),
        onToggle: () => {
          if (!projectsCollapsed) {
            cancelPendingProjectsReveal()
          }
          toggleCollapsedGroup(PROJECTS_SECTION_GROUP_KEY)
        }
      }
    : undefined

  return (
    <SidebarSectionHeader
      customizeSection={scopedWindow || agentsViewActive ? undefined : 'projects'}
      title={sidebarTitle}
      sectionId={inboxShowing ? 'activity' : groupBy === 'repo' ? 'projects' : 'workspaces'}
      reorderable={reorderable ?? collapsible}
      flushTop={flushTop}
      fold={fold}
      tourTarget={groupBy === 'repo' && !inboxShowing ? 'projects-collapse-all' : undefined}
      // Removing the portal target also dismisses the collapse-all tour when folded.
      titleAccessory={
        projectsCollapsed ? null : (
          <div
            ref={projectsCollapseTarget}
            className="relative flex shrink-0 items-center empty:hidden"
          />
        )
      }
      summary={
        inboxShowing ? (
          <span ref={activityCountTarget} className="flex shrink-0 items-center empty:hidden" />
        ) : undefined
      }
      actions={
        <SidebarHeaderActions
          onWorkspaceBoardMenuOpenChange={onWorkspaceBoardMenuOpenChange}
          agentsViewActive={agentsViewActive}
          inboxShowing={inboxShowing}
          activityOptionsTarget={activityOptionsTarget}
          projectScoped={projectScoped}
          windowScoped={scopedWindow}
          createInSearchRow={unified}
          threadListOnly={threadListOnly}
          folded={projectsCollapsed}
        />
      }
    />
  )
})

export default SidebarHeader
