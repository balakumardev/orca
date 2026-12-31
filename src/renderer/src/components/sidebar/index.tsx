import React, { useEffect, useMemo, useState } from 'react'
import { useAppStore } from '@/store/index'
import { useAppStoreFields, useAppStoreKey } from '@/store/use-app-store-keys'
import { TooltipProvider } from '@/components/ui/tooltip'
import SidebarHeader from './chrome/SidebarHeader'
import { SidebarActivityHeader } from './sidebar-activity-header'
import { SidebarStackedBody } from './sidebar-stacked-body'
import { ScopedWindowSidebarHost } from './chrome/TabWindowSidebarHost'
import { SecondarySidebarContent } from './chrome/SecondarySidebarContent'
import { SidebarResizeSeam } from './chrome/SidebarResizeSeam'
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
import SidebarToolbar from './chrome/SidebarToolbar'
import WorkspaceKanbanDrawer from './workspace-board/surface/WorkspaceKanbanDrawer'
import type { VirtualizedScrollAnchor } from '@/lib/list-interaction/virtualized-scrolling/useVirtualizedScrollAnchor'
import { useSidebarProjectDrop } from './project-admission/drop/useSidebarProjectDrop'
import { SidebarProjectDropOverlay } from './project-admission/drop/SidebarProjectDropOverlay'
import { useWorkspaceBoardPanel } from './workspace-board/surface/useWorkspaceBoardPanel'
import { useWorkspaceRevealBodyRedirect } from './worktree-list/navigation/use-workspace-reveal-body-redirect'
import { resolveLeftSidebarStyleVariables } from '@/app-shell/appearance/left-sidebar-appearance'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { AgentDashboardSidebarHost, MainSidebarBotsSection } from './sidebar-lazy-sections'
import { LoadingMarker, SidebarLoadingBoundary } from './SidebarLoadingStatus'
import { ThreadsSection } from './sidebar-activity-body'
import { ThreadRowsVisible } from './threads/unified/unified-threads-store'
import { ThreadListSection, showsThreadListOnly } from './threads/unified/sections'
import { lazyWithPreload } from '@/app-shell/startup/lazy-with-retry'
import { LocalGitToolchainScanBanner } from '../repo/toolchain/LocalGitToolchainScanBanner'
import { SeveredTerminalDaemonBanner } from '../maintenance/terminal-daemon/SeveredTerminalDaemonBanner'
import { StalledTerminalDaemonBanner } from '../maintenance/terminal-daemon/StalledTerminalDaemonBanner'
import { UnkeptTerminalsBanner } from '../maintenance/terminal-daemon/UnkeptTerminalsBanner'
import { LazySidebarViewExample } from './view-example/LazySidebarViewExample'
import { WslSidebarAskSlot } from '../wsl-move/WslSidebarAskSlot'
import { SidebarBotsSplit, SidebarProjectsListSlot } from './SidebarBotsSplit'
import { SidebarContentViewport } from './SidebarContentViewport'
import { SidebarSectionDragArea } from './SidebarSectionDragOverlay'
import { useSidebarSectionLayout } from './use-sidebar-section-layout'
import { useWorktreeRefreshOnRepoCountChange } from './use-worktree-refresh-on-repo-count-change'
import { selectActivityInboxEnabled } from '@/lib/activity-center-enabled'
import { WorktreeCardsIntroNotice } from './workspace-card/template/WorktreeCardsIntroNotice'
import {
  selectRailPageHidesWorkspaceList,
  selectWorkspaceListOpen,
  WORKSPACE_LIST_REGION_ID
} from '@/components/app-rail/app-rail-layout'
import { useRailPageListFocusRelease } from '@/components/app-rail/rail-page-list-focus-loss'
import { setWorkspaceListRegionPresent } from '@/components/app-rail/workspace-list-region-presence'
import { isWorkspaceBoardAvailable } from '../../../../shared/settings/workspace-board-availability'
import { appStoreActions } from '@/store/actions'

// Load the shared Activity badge/list pipeline after the sidebar shell.
const SidebarAgentsList = lazyWithPreload(() => import('../activity/sidebar/SidebarAgentsList'))

type SidebarProps = {
  worktreeScrollOffsetRef: React.MutableRefObject<number>
  worktreeScrollAnchorRef: React.MutableRefObject<VirtualizedScrollAnchor>
}

// oxlint-disable-next-line complexity -- each branch shows one section of the sidebar.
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
  const { setAgentDashboardDrawerOpen } = appStoreActions
  const settings = useAppStoreKey('settings')
  const projectScoped = isProjectWindow()
  const projectClaim = useCurrentWindowProjectClaim()
  const secondarySidebar = isSecondarySidebarWindow()
  const tabWindow = isTabWindow()
  const setScoped = projectScoped || secondarySidebar || tabWindow
  const unified = !setScoped && settings?.experimentalUnifiedSidebar === true
  const body = useAppStoreKey('sidebarBody')
  const showAgentDashboard = !setScoped && settings?.experimentalAgentDashboardPopout === true
  // Frozen per profile at first load: new profiles get no Workspace board entry point at all.
  const workspaceBoardAvailable = isWorkspaceBoardAvailable(settings)
  // With the experimental Activity Center and app rail on, Activity is an inbox opened from the rail; it mounts only while open.
  const activityInbox = useAppStoreFields(
    ['settings', 'appRailIntroStage'],
    (s) => !setScoped && selectActivityInboxEnabled(s)
  )
  const agentDashboardDrawerOpen = useAppStoreKey('agentDashboardDrawerOpen')
  const agentReadFilter = useAppStoreKey('agentsReadFilter')
  const setAgentReadFilter = appStoreActions.setAgentsReadFilter
  const showingAgents = !setScoped && (!unified || activityInbox) && body === 'agents'
  const agentGroupBy = useAppStoreKey('agentsGroupBy')
  const setAgentGroupBy = appStoreActions.setAgentsGroupBy
  const [agentQuery, setAgentQuery] = React.useState('')
  const [agentOptionsTarget, setAgentOptionsTarget] = React.useState<HTMLDivElement | null>(null)
  const [projectsCollapseTarget, setProjectsCollapseTarget] = React.useState<HTMLDivElement | null>(
    null
  )
  const [agentBadgeTarget, setAgentBadgeTarget] = React.useState<HTMLSpanElement | null>(null)
  // Retain scroll geometry across Agents-list unmounts.
  const agentsScrollTopRef = React.useRef(0)
  const statusBarVisible = useAppStoreKey('statusBarVisible')
  const [exampleShown, setExampleShown] = useState(false)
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

  useWorktreeRefreshOnRepoCountChange()

  useEffect(() => {
    if (!showAgentDashboard && agentDashboardDrawerOpen) {
      setAgentDashboardDrawerOpen(false)
    }
  }, [agentDashboardDrawerOpen, setAgentDashboardDrawerOpen, showAgentDashboard])

  const { containerRef, onResizeStart } = useWorkspaceSidebarResize(sidebarOpen)

  const drawerCoversSeam =
    workspaceBoardRenderedOpen || (showAgentDashboard && agentDashboardDrawerOpen)

  useWorkspaceRevealBodyRedirect(sidebarOpen && showingAgents)
  const threadListOnly = !setScoped && showsThreadListOnly(settings)
  const sections = useSidebarSectionLayout({
    settings,
    popoutWindow: setScoped,
    showingAgents
  })
  useEffect(() => {
    const state = useAppStore.getState()
    if (!setScoped && sidebarOpen && body === 'agents' && !state.activityPaneOpen) {
      state.toggleActivityPane()
    }
  }, [setScoped, sidebarOpen, body])
  const activityPaneOpen = useAppStore((s) => s.activityPaneOpen)
  const sidebarRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      containerRef.current = node
      dropOwnerRef(!setScoped && sidebarOpen ? node : null)
      setWorkspaceListRegionPresent(node !== null)
    },
    [containerRef, dropOwnerRef, setScoped, sidebarOpen]
  )

  const botsSection =
    sections.bots.shown && (sidebarOpen || MainSidebarBotsSection.isLoaded()) ? (
      <SidebarBotsSplit
        key="bots"
        projectsCollapsed={sections.projects.collapsed}
        projectsHidden={sections.projects.hidden}
        standalone={sections.bots.standalone}
        projectsFirst={sections.projectsFirst}
      >
        <SidebarLoadingBoundary section="bots">
          <MainSidebarBotsSection.WithFallback
            recoveryEnabled={sidebarOpen}
            sidebarOpen={sidebarOpen}
            fallback={<LoadingMarker active={sidebarOpen} />}
            onOpenBot={closeWorkspaceBoard}
            reorderable={!sections.bots.standalone}
            standalone={sections.bots.standalone}
          />
        </SidebarLoadingBoundary>
      </SidebarBotsSplit>
    ) : null
  const header = (
    <SidebarHeader
      activityInbox={activityInbox}
      hideActivityBell
      onWorkspaceBoardMenuOpenChange={setWorkspaceBoardMenuOpen}
      collapsible={sections.bots.shown}
      reorderable={sections.bots.shown || sections.threads.shown}
      projectsCollapseTarget={setProjectsCollapseTarget}
      projectScoped={projectScoped}
    />
  )
  const projectsVisible = sidebarOpen && !showingAgents && !sections.projects.collapsed
  const projectsSection = (
    <ThreadRowsVisible.Provider key="projects" value={projectsVisible}>
      {!sections.projects.hidden && header}
      {!isPairedWebClientWindow() && (
        <>
          <SeveredTerminalDaemonBanner />
          <StalledTerminalDaemonBanner />
          <UnkeptTerminalsBanner />
        </>
      )}
      {!showingAgents && (
        <>
          {sections.projects.collapsed ? null : (
            <>
              <LocalGitToolchainScanBanner />
              <WslSidebarAskSlot />
              {threadListOnly ? null : <WorktreeCardsIntroNotice />}
            </>
          )}
          <SidebarProjectsListSlot
            botsShown={sections.bots.shown || sections.threads.shown}
            collapsed={sections.projects.collapsed}
            covered={exampleShown}
          >
            {unified ? (
              <LazySidebarViewExample
                workspaces={!threadListOnly}
                onShownChange={setExampleShown}
              />
            ) : null}
            {threadListOnly ? (
              <ThreadListSection
                visible={projectsVisible}
                collapseTarget={projectsCollapseTarget}
              />
            ) : (
              <WorktreeListGate
                visible={projectsVisible}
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
            )}
          </SidebarProjectsListSlot>
          {sections.projects.collapsed || projectScoped ? null : <WslMovedProjectsSection />}
        </>
      )}
    </ThreadRowsVisible.Provider>
  )
  const sectionContent = {
    bots: botsSection,
    projects: projectsSection,
    threads: sections.threads.enabled && (
      <ThreadsSection
        key="threads"
        visible={sections.threads.shown && sidebarOpen}
        onOpen={closeWorkspaceBoard}
        standalone={sections.threads.standalone}
        projectsCollapsed={sections.projects.collapsed}
        projectsFirst={sections.threads.belowOpenSection}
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
          sections.order.map((section) =>
            rowsMounted || section === 'threads' ? sectionContent[section] : null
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
          {(rowsMounted || sections.threads.enabled) && (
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
