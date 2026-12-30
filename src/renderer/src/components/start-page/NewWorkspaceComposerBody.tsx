import { StartPageComposer } from './StartPageComposer'
import {
  hasRequestedProject,
  isGenericStartPage,
  useComposerLaunch
} from './new-workspace-composer-launch'
import type { ComposerBodyProps } from './new-workspace-composer-launch'
import { useComposerSubmitShortcut } from '../new-workspace/composer/use-composer-submit-shortcut'
import React, { Suspense, useRef, useState } from 'react'
import {
  useManageHostsSettingsAction,
  useManageProjectsSettingsAction
} from '@/components/new-workspace/type-ahead/manage-settings-navigation'
import {
  AgentSettingsDialog,
  ComposerAddProjectDialog
} from '../new-workspace/composer/composer-lazy-dialogs'
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import NewWorkspaceComposerCard from '@/components/new-workspace/composer/NewWorkspaceComposerCard'
import { restoreAgentSettingsInvoker } from '@/components/agent/restore-agent-settings-invoker'
import { useLatchedOpen } from '@/app-shell/root-surfaces/use-latched-open'
import { useComposerState } from '@/hooks/useComposerState'
import {
  composerAgentSetupAvailable,
  composerFolderTarget
} from '@/lib/workspace/creation/quick-workspace-agent-selection'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useTranslate } from '@/i18n/use-translate'
import { useLatestHandler } from '@/lib/use-latest-handler'
import { getFolderWorkspacePrimaryActionLabel } from '@/lib/workspace/creation/folder/folder-workspace-source-selection'

/** The create form, in its dialog or, with the Unified sidebar on, as the start page. */
export function NewWorkspaceComposerBody(props: ComposerBodyProps): React.JSX.Element {
  const { modalData, onClose, isSubmissionCancelled, isInFront, renderPage, taskBox } = props
  const t = useTranslate()
  const [preparingWorkspace, setPreparingWorkspace] = useState(!taskBox)
  const composer = useComposerState({
    preferRecentProject: renderPage !== undefined && isGenericStartPage(modalData),
    preparingWorkspace,
    awaitingProjectChoice: Boolean(
      modalData.resumed?.projectlessHostId &&
      !modalData.resumed.projectless &&
      !modalData.lockProject &&
      !hasRequestedProject(modalData)
    ),
    initialName: modalData.prefilledName ?? '',
    initialNote:
      modalData.recovery?.note ?? modalData.initialNote ?? modalData.resumed?.choices?.note,
    initialNoteIsAuto: modalData.initialNoteIsAuto ?? modalData.resumed?.choices?.autoNote,
    initialLinkedWorkItem: modalData.linkedWorkItem ?? null,
    initialGitHubWorkItem: modalData.initialGitHubWorkItem ?? null,
    initialTaskSourceContext: modalData.taskSourceContext ?? null,
    initialWorkspaceTarget: modalData.initialWorkspaceTarget ?? null,
    initialRepoId: modalData.initialRepoId,
    initialEphemeralVmRecipeId: modalData.initialEphemeralVmRecipeId,
    initialProjectGroupId: modalData.initialProjectGroupId,
    initialWorkspaceStatus: modalData.initialWorkspaceStatus,
    initialParentWorktreeId: modalData.initialParentWorktreeId,
    ...(modalData.initialBaseBranch ? { initialBaseBranch: modalData.initialBaseBranch } : {}),
    initialBaseBranchStartPoint: modalData.initialBaseBranchStartPoint,
    initialChoices: modalData.resumed?.choices,
    keepsSetupChoice: taskBox !== undefined,
    onCreated: onClose,
    isSubmissionCancelled,
    isInFront,
    draftScopeKey: taskBox?.draftScopeKey,
    ...(modalData.telemetrySource ? { telemetrySource: modalData.telemetrySource } : {}),
    enableIssueAutomation: modalData.enableIssueAutomation === true
  })
  const { cardProps, composerRef, nameInputRef } = composer
  // Layer agent settings over the composer so edits retain the typed workspace/repo selection.
  const [agentSettingsOpen, setAgentSettingsOpen] = useState(false)
  const agentSettingsMounted = useLatchedOpen(agentSettingsOpen)
  const agentSettingsInvoker = useRef<HTMLButtonElement | null>(null)
  const { agent, typed, page, submission, addProject, addingProject, folder, setFolder, runOn } =
    useComposerLaunch(props, composer)
  // Placement depends on the form. Re-render before committing any workspace effects.
  if (preparingWorkspace !== !page.startsThread) {
    setPreparingWorkspace(!page.startsThread)
  }
  const { createBlocked, handleCreate, pendingEmojiShortcodes } = submission
  const {
    observation,
    launchWorkspace,
    agentPreferences,
    quickAgent,
    chipAgentIds,
    pickerDraft,
    handleQuickAgentChange,
    agentSurfaceRows
  } = agent
  const replacePendingAdd =
    <T extends unknown[]>(select: (...args: T) => void) =>
    (...args: T) => {
      addProject.addProjectController.onOpenChange(false)
      setFolder(null)
      select(...args)
    }
  const isFolderWorkspaceTarget =
    !page.composerProps?.noProject?.selected &&
    cardProps.projectOptions.find((option) => option.id === cardProps.selectedProjectId)?.kind ===
      'project-group'
  const primaryActionLabel = isFolderWorkspaceTarget
    ? getFolderWorkspacePrimaryActionLabel(t)
    : cardProps.selectedRepoIsGit
      ? t('auto.components.NewWorkspaceComposerModal.createWorktree', 'Create worktree')
      : t('auto.components.NewWorkspaceComposerModal.createWorkspace', 'Create workspace')

  // Let Radix own Escape for the topmost layer. This dialog auto-focuses input, so page-style blur-first handling swallowed its first Escape.
  const nestedDialogOpen = agentSettingsOpen || addingProject || addProject.nestedDialogCount > 0
  const submitPage = useLatestHandler(() => {
    if (!page.submitTask()) {
      handleCreate()
    }
  })
  useComposerSubmitShortcut({
    composerRef,
    createBlocked,
    handleCreate: renderPage ? submitPage : handleCreate,
    nestedDialogOpen
  })

  // The start page stays mounted behind Settings, so nothing typed there is lost.
  const hasUnsavedDraft = !renderPage && typed
  const handleManageProjects = useManageProjectsSettingsAction(hasUnsavedDraft)
  const handleManageHosts = useManageHostsSettingsAction(hasUnsavedDraft)
  const composerExecutionHostId =
    observation.model.state === 'settled'
      ? observation.model.pickerContext?.executionHostId
      : launchWorkspace.executionHostId

  const form = (
    <>
      {renderPage ? null : (
        <DialogHeader className="gap-1">
          <DialogTitle className="text-base font-semibold">
            {isFolderWorkspaceTarget
              ? t(
                  'auto.components.sidebar.FolderWorkspaceComposerDialog.title',
                  'Create Folder Workspace'
                )
              : primaryActionLabel}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {t(
              'components.newWorkspace.createDescription',
              'Choose the project and workspace name. Select an agent if you want to start one.'
            )}
          </DialogDescription>
        </DialogHeader>
      )}
      <NewWorkspaceComposerCard
        contextualTourSource={modalData.contextualTourSource}
        // Keep focus rings inside the scroll padding while aligning content edges to the dialog's 24px inset.
        contentClassName="-mx-2 flex-1 overflow-y-auto px-2 pb-1 scrollbar-sleek"
        composerRef={composerRef}
        nameInputRef={nameInputRef}
        quickAgent={quickAgent}
        agentPickerDraft={pickerDraft}
        {...agentPreferences}
        agentSetupDisabled={
          observation.model.state !== 'settled' ||
          !composerAgentSetupAvailable({
            executionHostId: composerExecutionHostId,
            hostCapabilities: observation.hostCapabilities,
            folderTarget: composerFolderTarget(isFolderWorkspaceTarget, launchWorkspace.kind),
            hostOnline: observation.hostOnline
          })
        }
        onQuickAgentChange={handleQuickAgentChange}
        {...cardProps}
        startPage={
          page.composerProps && {
            ...page.composerProps,
            projectChips: composer.projectChips,
            quickOpen: page.composerProps.quickOpen && {
              ...page.composerProps.quickOpen,
              disabled: addingProject || submission.waiting
            },
            Composer: StartPageComposer
          }
        }
        onRepoChange={replacePendingAdd(cardProps.onRepoChange)}
        onProjectChange={replacePendingAdd(page.onProjectChange)}
        onProjectHostSetupChange={replacePendingAdd(cardProps.onProjectHostSetupChange)}
        noProjectRunOn={runOn && { ...runOn, onChange: replacePendingAdd(runOn.onChange) }}
        onEphemeralVmRecipeChange={replacePendingAdd(cardProps.onEphemeralVmRecipeChange)}
        pendingEmojiShortcodes={pendingEmojiShortcodes}
        projectLocked={modalData.lockProject === true}
        // Chips list offered agents, keeping a pick whose chat is still being learned.
        detectedAgentIds={chipAgentIds}
        createDisabled={createBlocked}
        agentSurfaceRows={agentSurfaceRows}
        primaryActionLabel={primaryActionLabel}
        onOpenAgentSettings={(invoker) => {
          agentSettingsInvoker.current = invoker
          setAgentSettingsOpen(true)
        }}
        onCreate={handleCreate}
        onAddProjectOverride={replacePendingAdd(addProject.handleOpenAddProject)}
        onAddProjectEntryRequest={replacePendingAdd(addProject.handleOpenAddProjectEntryRequest)}
        onNestedDialogOpenChange={replacePendingAdd(addProject.handleNestedDialogOpenChange)}
        onManageProjects={handleManageProjects}
        onManageHosts={handleManageHosts}
      />
      {agentSettingsMounted ? (
        <Suspense fallback={null}>
          <AgentSettingsDialog
            open={agentSettingsOpen}
            onOpenChange={setAgentSettingsOpen}
            hostTarget={structuredAgentSessionTargetForHost(composerExecutionHostId) ?? undefined}
            onCloseAutoFocus={(event) => {
              const invoker = agentSettingsInvoker.current
              agentSettingsInvoker.current = null
              restoreAgentSettingsInvoker(event, invoker)
            }}
          />
        </Suspense>
      ) : null}
      {addProject.addProjectMounted ? (
        <Suspense fallback={null}>
          <ComposerAddProjectDialog
            key={addProject.addProjectController.entryRequest?.id}
            hosted={addProject.addProjectController}
            folder={folder}
            onFolderChange={setFolder}
          />
        </Suspense>
      ) : null}
    </>
  )
  return <>{renderPage ? renderPage(form) : form}</>
}
