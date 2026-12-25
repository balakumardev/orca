import React, { useEffect, useMemo } from 'react'
import { useAppStore } from '@/store/index'
import { useAppStoreFields, useAppStoreKey } from '@/store/use-app-store-keys'
import { TooltipProvider } from '@/components/ui/tooltip'
import SidebarHeader from './chrome/SidebarHeader'
import { SidebarActivityHeader } from './sidebar-activity-header'
import { SidebarStackedBody } from './sidebar-stacked-body'
import { ScopedWindowSidebarHost } from './chrome/TabWindowSidebarHost'
import { SecondarySidebarContent } from './chrome/SecondarySidebarContent'
import { SidebarResizeSeam } from './chrome/SidebarResizeSeam'
export { WORKTREE_SIDEBAR_RESIZE_HANDLE_CLASS_NAME } from './chrome/SidebarResizeSeam'
import {
  isProjectWindow,
  isSecondarySidebarWindow,
  isTabWindow,
  useCurrentWindowProjectClaim
} from '@/lib/workspace/ownership/window-ownership-client'
import { useWorkspaceSidebarResize } from './chrome/use-workspace-sidebar-resize'
import { LazySetupScriptPromptCard } from './setup-script-prompts/LazySetupScriptPromptCard'
import { SidebarUpdatePillGate } from './updates/SidebarUpdatePillGate'
import { WorktreeListGate } from './worktree-list/listing/WorktreeListGate'
import WslMovedProjectsSection from '../wsl-move/WslMovedProjectsSection'
import HiddenProjectsSection from './hidden-projects/HiddenProjectsSection'
import SidebarToolbar from './chrome/SidebarToolbar'
import WorkspaceKanbanDrawer from './workspace-board/surface/WorkspaceKanbanDrawer'
import type { VirtualizedScrollAnchor } from '@/lib/list-interaction/virtualized-scrolling/useVirtualizedScrollAnchor'
import { ActivityThreadCollapseContext } from '@/components/activity/thread-list/activity-thread-collapse-context'
import { useSidebarProjectDrop } from './project-admission/drop/useSidebarProjectDrop'
import { SidebarProjectDropOverlay } from './project-admission/drop/SidebarProjectDropOverlay'
import { useWorkspaceBoardPanel } from './workspace-board/surface/useWorkspaceBoardPanel'
import { useWorkspaceRevealBodyRedirect } from './worktree-list/navigation/use-workspace-reveal-body-redirect'
import { resolveLeftSidebarStyleVariables } from '@/app-shell/appearance/left-sidebar-appearance'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { AgentDashboardSidebarHost, MainSidebarBotsSection } from './sidebar-lazy-sections'
import { LoadingMarker, SidebarLoadingBoundary } from './SidebarLoadingStatus'
import { ThreadsSection, useActivityFolds } from './sidebar-activity-body'
import { lazyWithPreload } from '@/app-shell/startup/lazy-with-retry'
import { LocalGitToolchainScanBanner } from '../repo/toolchain/LocalGitToolchainScanBanner'
import { SeveredTerminalDaemonBanner } from '../maintenance/terminal-daemon/SeveredTerminalDaemonBanner'
import { StalledTerminalDaemonBanner } from '../maintenance/terminal-daemon/StalledTerminalDaemonBanner'
import { WslSidebarAskSlot } from '../wsl-move/WslSidebarAskSlot'
import { SidebarBotsSplit, SidebarProjectsListSlot } from './SidebarBotsSplit'
import { SidebarContentViewport } from './SidebarContentViewport'
import { SidebarSectionDragArea } from './SidebarSectionDragOverlay'
import { PROJECTS_SECTION_GROUP_KEY } from '../../../../shared/sidebar-list/sections/group-keys'
import { sidebarSectionVisibility } from './sidebar-section-visibility'
import { selectBotsEnabled } from '@/lib/bots-enabled'
import { WorktreeCardsIntroNotice } from './workspace-card/template/WorktreeCardsIntroNotice'
import {
  selectRailPageHidesWorkspaceList,
  selectWorkspaceListOpen,
  WORKSPACE_LIST_REGION_ID
} from '@/components/app-rail/app-rail-layout'
import { useRailPageListFocusRelease } from '@/components/app-rail/rail-page-list-focus-loss'
import { setWorkspaceListRegionPresent } from '@/components/app-rail/workspace-list-region-presence'
import { SidebarModalHost } from './SidebarModalHost'
import { isWorkspaceBoardAvailable } from '../../../../shared/settings/workspace-board-availability'
import { appStoreActions } from '@/store/actions'
import { sidebarSectionOrder } from '../../../../shared/sidebar-section-order'

// Load the shared Activity badge/list pipeline after the sidebar shell.
const SidebarAgentsList = lazyWithPreload(() => import('../activity/sidebar/SidebarAgentsList'))

type SidebarProps = {
  worktreeScrollOffsetRef: React.MutableRefObject<number>
  worktreeScrollAnchorRef: React.MutableRefObject<VirtualizedScrollAnchor>
}

function Sidebar({
  worktreeScrollOffsetRef,
  worktreeScrollAnchorRef
}: SidebarProps): React.JSX.Element {
  // Whether the list shows: collapsed on a rail page (rail on) while the saved choice stays.
  const sidebarOpen = useAppStore(selectWorkspaceListOpen)
  // Why the saved choice: a rail page only hides the rows (zero width, inert), so their drafts, open dialogs, sort
  // session and smart-sort latch survive the visit; only the user's own collapse unmounts them.
  const rowsMounted = useAppStoreKey('sidebarOpen')
  const hiddenByRailPage = useAppStore(selectRailPageHidesWorkspaceList)
  useRailPageListFocusRelease(hiddenByRailPage)
  const { setAgentDashboardDrawerOpen, fetchAllWorktrees } = appStoreActions
  const repoCount = useAppStoreKey('repos', (s) => s.length)
  const startupWorktreeRefreshCompleted = useAppStoreKey('startupWorktreeRefreshCompleted')
  const settings = useAppStoreKey('settings')
  const projectScoped = isProjectWindow()
  const projectClaim = useCurrentWindowProjectClaim()
  const secondarySidebar = isSecondarySidebarWindow()
  const tabWindow = isTabWindow()
  const setScoped = projectScoped || secondarySidebar || tabWindow
  const sidebarBody = useAppStoreKey('sidebarBody', (s) =>
    setScoped ? 'workspaces' : (s ?? 'workspaces')
  )
  const showAgentDashboard = !setScoped && settings?.experimentalAgentDashboardPopout === true
  // Frozen per profile at first load: new profiles get no Workspace board entry point at all.
  const workspaceBoardAvailable = isWorkspaceBoardAvailable(settings)
  const agentDashboardDrawerOpen = useAppStoreKey('agentDashboardDrawerOpen')
  const agentReadFilter = useAppStoreKey('agentsReadFilter')
  const setAgentReadFilter = appStoreActions.setAgentsReadFilter
  const agentGroupBy = useAppStoreKey('agentsGroupBy')
  const setAgentGroupBy = appStoreActions.setAgentsGroupBy
  const [agentQuery, setAgentQuery] = React.useState('')
  const [agentOptionsTarget, setAgentOptionsTarget] = React.useState<HTMLDivElement | null>(null)
  const [projectsCollapseTarget, setProjectsCollapseTarget] = React.useState<HTMLDivElement | null>(
    null
  )
  const [agentBadgeTarget, setAgentBadgeTarget] = React.useState<HTMLSpanElement | null>(null)
  const agentsScrollTopRef = React.useRef(0)
  const agentsCollapseState = useActivityFolds()
  const statusBarVisible = useAppStoreKey('statusBarVisible')
  const leftSidebarStyle = useMemo(() => resolveLeftSidebarStyleVariables(settings), [settings])
  const { dropOwnerRef, dropHandlers, affordance } = useSidebarProjectDrop()
  const {
    workspaceBoardOpen,
    workspaceBoardRenderedOpen,
    workspaceBoardDragPreviewOpen,
    workspaceBoardMenuOpen,
    toggleWorkspaceBoard,
    handleWorkspaceBoardOpenChange,
    setWorkspaceBoardMenuOpen,
    closeWorkspaceBoard,
    previewWorkspaceBoardFromDrag,
    solidifyWorkspaceBoardFromDrag,
    cancelWorkspaceBoardDragPreview
  } = useWorkspaceBoardPanel()

  const previousRepoCountRef = React.useRef(repoCount)
  useEffect(() => {
    const repoCountChanged = previousRepoCountRef.current !== repoCount
    previousRepoCountRef.current = repoCount
    // Why: App owns the initial all-host scan; partial startup catalogs must not trigger broad scans or stale-state purges.
    if (startupWorktreeRefreshCompleted && repoCountChanged && repoCount > 0) {
      void fetchAllWorktrees()
    }
  }, [repoCount, startupWorktreeRefreshCompleted, fetchAllWorktrees])

  useEffect(() => {
    if (!showAgentDashboard && agentDashboardDrawerOpen) {
      setAgentDashboardDrawerOpen(false)
    }
  }, [agentDashboardDrawerOpen, setAgentDashboardDrawerOpen, showAgentDashboard])

  const { containerRef, onResizeStart } = useWorkspaceSidebarResize(sidebarOpen)

  const drawerCoversSeam =
    workspaceBoardRenderedOpen || (showAgentDashboard && agentDashboardDrawerOpen)

  useWorkspaceRevealBodyRedirect(sidebarOpen && sidebarBody === 'agents')
  const sidebarProjectsFirst = useAppStoreKey('sidebarProjectsFirst')
  const sidebarThreadsPosition = useAppStoreKey('sidebarThreadsPosition')
  const sectionOrder = sidebarSectionOrder({ sidebarProjectsFirst, sidebarThreadsPosition })
  const botsEnabled = useAppStoreFields(['settings', 'orcaProfileAuthStatus'], selectBotsEnabled)
  const sectionsVisible = sidebarSectionVisibility(settings, botsEnabled)
  const mainList = !setScoped && sidebarBody !== 'agents'
  const botsShown = mainList && sectionsVisible.bots
  const threadsEnabled = !setScoped && sectionsVisible.threads
  const threadsShown = mainList && sectionsVisible.threads
  const projectsHidden = mainList && !sectionsVisible.projects
  const projectsCollapsed = useAppStoreKey(
    'collapsedGroups',
    (groups) => projectsHidden || (botsShown && groups.has(PROJECTS_SECTION_GROUP_KEY))
  )
  const botsOnly = projectsHidden && !threadsShown
  // The stacked layout has no sidebarBody 'agents' view or inbox; keep the Activity pane reachable in-scope.
  const activityPaneOpen = useAppStore((s) => s.activityPaneOpen)
  const openActivityPane = React.useCallback(() => {
    const state = useAppStore.getState()
    if (!state.activityPaneOpen) {
      state.toggleActivityPane()
    }
  }, [])
  useEffect(() => {
    if (!setScoped && sidebarOpen && sidebarBody === 'agents') {
      openActivityPane()
    }
  }, [openActivityPane, setScoped, sidebarBody, sidebarOpen])
  const sidebarRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      containerRef.current = node
      dropOwnerRef(!setScoped && sidebarOpen ? node : null)
      setWorkspaceListRegionPresent(node !== null)
    },
    [containerRef, dropOwnerRef, setScoped, sidebarOpen]
  )

  const botsSection =
    botsShown && (sidebarOpen || MainSidebarBotsSection.isLoaded()) ? (
      <SidebarBotsSplit
        key="bots"
        projectsCollapsed={projectsCollapsed}
        projectsHidden={projectsHidden}
        standalone={botsOnly}
        projectsFirst={sidebarProjectsFirst}
      >
        <SidebarLoadingBoundary section="bots">
          <MainSidebarBotsSection.WithFallback
            recoveryEnabled={sidebarOpen}
            sidebarOpen={sidebarOpen}
            fallback={<LoadingMarker active={sidebarOpen} />}
            onOpenBot={closeWorkspaceBoard}
            reorderable={!botsOnly}
            standalone={botsOnly}
          />
        </SidebarLoadingBoundary>
      </SidebarBotsSplit>
    ) : null
  const projectsSection = (
    <React.Fragment key="projects">
      {!projectsHidden && (
        <SidebarHeader
          onWorkspaceBoardMenuOpenChange={setWorkspaceBoardMenuOpen}
          collapsible={botsShown}
          reorderable={botsShown || threadsShown}
          projectsCollapseTarget={setProjectsCollapseTarget}
          projectScoped={projectScoped}
        />
      )}
      {!isPairedWebClientWindow() && (
        <>
          <SeveredTerminalDaemonBanner />
          <StalledTerminalDaemonBanner />
        </>
      )}
      {projectsCollapsed ? null : (
        <>
          <LocalGitToolchainScanBanner />
          <WslSidebarAskSlot />
          <WorktreeCardsIntroNotice />
        </>
      )}
      <SidebarProjectsListSlot botsShown={botsShown || threadsShown} collapsed={projectsCollapsed}>
        <WorktreeListGate
          visible={sidebarOpen && !projectsCollapsed}
          scrollOffsetRef={worktreeScrollOffsetRef}
          scrollAnchorRef={worktreeScrollAnchorRef}
          workspaceBoardOpen={workspaceBoardOpen}
          onWorktreeCardClick={closeWorkspaceBoard}
          // Omitted callbacks fall back to the no-op that turns the drag-to-board preview off.
          {...(workspaceBoardAvailable
            ? {
                onWorkspaceBoardDragPreviewStart: previewWorkspaceBoardFromDrag,
                onWorkspaceBoardDragPreviewCommit: solidifyWorkspaceBoardFromDrag,
                onWorkspaceBoardDragPreviewCancel: cancelWorkspaceBoardDragPreview
              }
            : {})}
          projectsCollapseTarget={projectsCollapseTarget}
        />
      </SidebarProjectsListSlot>
      {projectsCollapsed || projectScoped ? null : <WslMovedProjectsSection />}
      {projectsCollapsed || projectScoped ? null : <HiddenProjectsSection />}
    </React.Fragment>
  )
  const sections = {
    bots: botsSection,
    projects: projectsSection,
    threads: threadsEnabled && (
      <ThreadsSection
        key="threads"
        visible={threadsShown && sidebarOpen}
        onOpen={closeWorkspaceBoard}
        standalone={projectsHidden && !botsShown}
        projectsCollapsed={projectsCollapsed}
        projectsFirst={
          sectionOrder.indexOf(projectsCollapsed ? 'bots' : 'projects') <
          sectionOrder.indexOf('threads')
        }
      />
    )
  }

  const workspaceList = (
    <SidebarSectionDragArea sidebarStyle={leftSidebarStyle}>
      <SidebarContentViewport>
        {secondarySidebar ? (
          <SecondarySidebarContent
            visible={sidebarOpen}
            onOpenBot={closeWorkspaceBoard}
            worktreeScrollOffsetRef={worktreeScrollOffsetRef}
            worktreeScrollAnchorRef={worktreeScrollAnchorRef}
            workspaceBoardOpen={workspaceBoardOpen}
            onWorktreeCardClick={closeWorkspaceBoard}
            onWorkspaceBoardMenuOpenChange={setWorkspaceBoardMenuOpen}
            onWorkspaceBoardDragPreviewStart={previewWorkspaceBoardFromDrag}
            onWorkspaceBoardDragPreviewCommit={solidifyWorkspaceBoardFromDrag}
            onWorkspaceBoardDragPreviewCancel={cancelWorkspaceBoardDragPreview}
            projectsCollapseTarget={projectsCollapseTarget}
            onProjectsCollapseTargetChange={setProjectsCollapseTarget}
          />
        ) : tabWindow || projectScoped ? (
          <ScopedWindowSidebarHost
            visible={sidebarOpen}
            isTab={tabWindow}
            projectRepoId={projectClaim?.repoId}
            onOpenBot={closeWorkspaceBoard}
            worktreeScrollOffsetRef={worktreeScrollOffsetRef}
            worktreeScrollAnchorRef={worktreeScrollAnchorRef}
            workspaceBoardOpen={workspaceBoardOpen}
            onWorktreeCardClick={closeWorkspaceBoard}
            onWorkspaceBoardMenuOpenChange={setWorkspaceBoardMenuOpen}
            onWorkspaceBoardDragPreviewStart={previewWorkspaceBoardFromDrag}
            onWorkspaceBoardDragPreviewCommit={solidifyWorkspaceBoardFromDrag}
            onWorkspaceBoardDragPreviewCancel={cancelWorkspaceBoardDragPreview}
            projectsCollapseTarget={projectsCollapseTarget}
            onProjectsCollapseTargetChange={setProjectsCollapseTarget}
          />
        ) : (
          sectionOrder.map((section) =>
            rowsMounted || section === 'threads' ? sections[section] : null
          )
        )}
      </SidebarContentViewport>
    </SidebarSectionDragArea>
  )

  return (
    <TooltipProvider>
      {/* Why: the handle lives outside the clipped sidebar so its outer half isn't cut off. */}
      <div className="relative flex min-h-0 flex-shrink-0 scrollbar-sleek-parent">
        <div
          ref={sidebarRef}
          data-sidebar-content-shell=""
          // Lets the app-rail shell fill the content panel's rounded corners with the tint (main.css).
          data-sidebar-tinted={leftSidebarStyle ? '' : undefined}
          id={WORKSPACE_LIST_REGION_ID}
          className="relative min-h-0 flex-shrink-0 grow bg-worktree-sidebar flex flex-col overflow-hidden"
          style={leftSidebarStyle}
          // Hidden rows stay mounted but out of the tab order, pointer and accessibility tree.
          inert={hiddenByRailPage || undefined}
          aria-hidden={hiddenByRailPage || undefined}
          {...(setScoped ? {} : dropHandlers)}
        >
          {/* Keep one history owner across sidebar toggles, including clients without IndexedDB. */}
          {(rowsMounted || threadsEnabled) && (
            <>
              {rowsMounted ? (
                setScoped ? (
                  workspaceList
                ) : (
                  <SidebarStackedBody
                    activityOpen={activityPaneOpen}
                    workspaces={workspaceList}
                    activityHeader={
                      <SidebarActivityHeader
                        badgeTarget={setAgentBadgeTarget}
                        optionsTarget={setAgentOptionsTarget}
                      />
                    }
                    activity={
                      <ActivityThreadCollapseContext.Provider value={agentsCollapseState}>
                        <SidebarAgentsList
                          active={activityPaneOpen}
                          visible={activityPaneOpen}
                          readFilter={agentReadFilter}
                          setReadFilter={setAgentReadFilter}
                          groupBy={agentGroupBy}
                          setGroupBy={setAgentGroupBy}
                          query={agentQuery}
                          setQuery={setAgentQuery}
                          optionsTarget={agentOptionsTarget}
                          badgeTarget={agentBadgeTarget}
                          scrollTopRef={agentsScrollTopRef}
                        />
                      </ActivityThreadCollapseContext.Provider>
                    }
                  />
                )
              ) : (
                workspaceList
              )}

              {/* Popped-out windows omit setup prompts, update pills, and the bottom settings/footer bar. */}
              {!rowsMounted || setScoped ? null : (
                <div className="relative mt-auto shrink-0">
                  <LazySetupScriptPromptCard />
                  <SidebarUpdatePillGate />

                  <SidebarToolbar
                    workspaceBoardAvailable={workspaceBoardAvailable}
                    workspaceBoardOpen={workspaceBoardOpen}
                    workspaceBoardDragPreviewOpen={workspaceBoardDragPreviewOpen}
                    onWorkspaceBoardToggle={toggleWorkspaceBoard}
                    projectScoped={false}
                  />
                </div>
              )}
            </>
          )}

          {!setScoped && sidebarOpen && affordance.visible ? (
            <SidebarProjectDropOverlay affordance={affordance} />
          ) : null}
        </div>

        {sidebarOpen && (
          <SidebarResizeSeam drawerCoversSeam={drawerCoversSeam} onResizeStart={onResizeStart} />
        )}
      </div>

      <SidebarModalHost />
      {!setScoped ? (
        <WorkspaceKanbanDrawer
          leftSidebarStyle={leftSidebarStyle}
          open={workspaceBoardRenderedOpen}
          statusBarVisible={statusBarVisible}
          dragPreview={workspaceBoardDragPreviewOpen}
          preserveOpenForMenu={workspaceBoardMenuOpen}
          onOpenChange={handleWorkspaceBoardOpenChange}
          onMenuOpenChange={setWorkspaceBoardMenuOpen}
        />
      ) : null}
      {showAgentDashboard ? (
        <AgentDashboardSidebarHost.WithFallback
          fallback={null}
          sidebarOpen={sidebarOpen}
          workspaceBoardOpen={workspaceBoardOpen}
          closeWorkspaceBoard={closeWorkspaceBoard}
          leftSidebarStyle={leftSidebarStyle}
          statusBarVisible={statusBarVisible}
        />
      ) : null}
    </TooltipProvider>
  )
}

export default React.memo(Sidebar)
