import type React from 'react'
import { useCallback, useEffect, useState } from 'react'
import type { StartPageDraft } from '@/store/slices/ui/start-page-state'
import { useNoProjectChoice } from './use-no-project-choice'
import { useStartPageHostUpdate } from './use-start-page-host-update'
import { useStartPage, type StartPageTaskSource } from './use-start-page'
import {
  asksForNewWorkspace,
  hasComposerModalUnsavedDraft,
  type ComposerModalData
} from '../new-workspace/composer/composer-modal-data'
import { readNativeChatComposerDraft } from '@/store/native-chat/drafts/native-chat-composer-draft-store'
import { sameNativeChatComposerDraftContent } from '@/store/native-chat/drafts/native-chat-composer-draft-comparison'
import { useComposerAutoSubmit } from '../new-workspace/use-composer-auto-submit'
import { forkComposerTargetGuard } from '../new-workspace/composer/composer-modal-auto-submit-wiring'
import { useCreateAfterEmojiShortcodes } from '../new-workspace/composer/use-create-after-emoji-shortcodes'
import { toast } from 'sonner'
import {
  formatWorkspaceCreateError,
  getWorkspaceCreateErrorToastMessage
} from '@/lib/workspace/creation/workspace-create-error-format'
import { useAppStore } from '@/store/index'
import { appStoreActions } from '@/store/actions'
import { useComposerHostedAddProject } from '../new-workspace/project-selection/use-composer-hosted-add-project'
import type { useComposerState } from '@/hooks/useComposerState'
import type { ComposerSubmitOutcome } from '@/hooks/composer-state/workspace-target/composer-target-store'
import { translate } from '@/i18n/i18n'
import { useLatestHandler } from '@/lib/use-latest-handler'
import { useComposerQuickAgent } from '../new-workspace/composer/use-composer-quick-agent'

export type ComposerBodyProps = {
  modalData: ComposerModalData
  onClose: (outcome: ComposerSubmitOutcome) => void
  isSubmissionCancelled: () => boolean
  /** The page still has the view: once it was left, what it sent goes on in the background. */
  isInFront?: () => boolean
  /** Draws the form as the start page: the frame decides where it goes. */
  renderPage?: (form: React.ReactNode) => React.ReactNode
  /** The start page's task box, given by the page so the dialog never loads it. */
  taskBox?: StartPageTaskSource
  onDraftChange?: (draft: StartPageDraft) => void
  /** Told whether a create still runs, which has to finish before the form can go. */
  onBusyChange?: (busy: boolean) => void
  /** Told whether closing the dialog would lose something the user entered. */
  onUnsavedDraftChange?: (hasUnsavedDraft: boolean) => void
}

export function hasRequestedProject(data: ComposerModalData): boolean {
  return Boolean(data.initialRepoId || data.initialProjectGroupId || data.initialWorkspaceTarget)
}

export function isGenericStartPage(data: ComposerModalData): boolean {
  return !(
    data.lockProject ||
    data.initialRepoId ||
    data.initialProjectGroupId ||
    data.initialWorkspaceTarget ||
    data.taskSourceContext ||
    data.resumed ||
    data.directSetup ||
    (asksForNewWorkspace(data) && !data.reopenAnyDraft)
  )
}

export function useComposerLaunch(
  {
    modalData,
    renderPage,
    taskBox,
    onDraftChange,
    onBusyChange,
    onUnsavedDraftChange,
    onClose,
    isSubmissionCancelled,
    isInFront
  }: ComposerBodyProps,
  composer: ReturnType<typeof useComposerState>
) {
  const {
    cardProps,
    composerRef,
    submitQuick,
    createDisabled: formDisabled,
    prompt,
    nameInputRef,
    selectAddedProjectRepo,
    selectAddedProjectGroup
  } = composer
  const [openedInWorkspace] = useState(() => Boolean(useAppStore.getState().activeWorktreeId))
  const requestedProject = hasRequestedProject(modalData)
  // A bare request for a new workspace needs no project either; one without gets its own folder.
  const defaultToChat =
    isGenericStartPage({ ...modalData, startsWorkspace: undefined }) &&
    composer.projectChips?.ranked.length === 0
  const startInChat = isGenericStartPage(modalData) && modalData.startInChat === true
  const noProject = useNoProjectChoice({
    onStartPage: renderPage !== undefined && !modalData.lockProject,
    // An environment made on create is not a host yet, so its agents stay unknown.
    lacksProject:
      !modalData.lockProject &&
      !cardProps.selectedProjectId &&
      !cardProps.selectedEphemeralVmRecipeId,
    hosts: composer.hosts,
    onChooseWorkspaceHost: composer.waitForProjectChoice,
    // A page opened for a project waits for it, even when its host is the last one to load.
    inProject:
      (requestedProject && !modalData.resumed) ||
      ((requestedProject || openedInWorkspace) && cardProps.projectOptions.length > 0),
    startsWorkspace: asksForNewWorkspace(modalData),
    resumed: modalData.resumed,
    defaultToChat,
    startInChat
  })
  const agent = useComposerQuickAgent(cardProps, modalData, noProject)
  const { quickAgent, readAgentPick, pickerDraft, readPickerInputs, launchSelection } = agent
  const hostUpdate = useStartPageHostUpdate({
    enabled: renderPage !== undefined,
    hostId: noProject.selected
      ? noProject.hostId
      : cardProps.selectedEphemeralVmRecipeId
        ? null
        : cardProps.selectedRepoExecutionHostId,
    agent: quickAgent,
    wantsChat: launchSelection.wantsChat === true,
    hostCapabilities: agent.observation.hostCapabilities
  })
  const { resumed } = modalData
  const typed = hasComposerModalUnsavedDraft(
    cardProps,
    resumed ? { prefilledName: resumed.openedName } : modalData,
    pickerDraft
  )
  const page = useStartPage({
    modalData,
    composer,
    taskBox,
    noProject,
    // Only the main window opens a chat without a project; New workspace keeps to agents.
    opensChat:
      noProject.defaultChatHost !== null &&
      (startInChat || (defaultToChat && !asksForNewWorkspace(modalData))),
    hostUpdate,
    agent: quickAgent,
    readAgentPick,
    choice: launchSelection.choice,
    readPickerInputs,
    // A linked item or a stopped create is worth finding again under the name it came with.
    changed: typed || cardProps.smartNameSelection !== null || composer.hasStoppedForSetup,
    onDraftChange,
    onClose,
    isCancelled: isSubmissionCancelled,
    isInFront
  })
  const { startsThread, terminalCommand, readCreateOptions, readResume } = page
  const addProject = useComposerHostedAddProject({
    nameInputRef,
    selectAddedProjectRepo: useLatestHandler((repoId) => {
      noProject.choose(false)
      selectAddedProjectRepo(repoId)
    }),
    selectAddedProjectGroup: useLatestHandler((groupId) => {
      noProject.choose(false)
      return selectAddedProjectGroup(groupId)
    })
  })
  const [folder, setFolder] = useState<Record<string, unknown> | null>(null)
  const addingProject = addProject.addProjectOpen || folder !== null
  const createDisabled =
    page.composerProps?.botMentionBlocked === true ||
    (startsThread ? page.startDisabled : formDisabled) ||
    (!page.talksToContact &&
      (!launchSelection.ready || hostUpdate?.need === 'start' || hostUpdate?.running === true)) ||
    addingProject

  const createNow = useCallback(async (): Promise<void> => {
    // A preset edit can start while Create waits for emoji shortcodes.
    if (createDisabled || composerRef.current?.hasAttribute('data-sparse-preset-editing')) {
      return
    }
    const createOptions = readCreateOptions()
    const resume = readResume()
    const openForm = (): void => {
      appStoreActions.openModal('new-workspace-composer', {
        ...resume,
        resumed: resume.resumed && {
          ...resume.resumed,
          agentWasInUse: resume.resumed.agent?.agent === quickAgent,
          // A start page keeps Run, but the script or policy may have changed since.
          ...(resume.resumed.choices?.setupDecision === 'run'
            ? { choices: { ...resume.resumed.choices, setupDecision: undefined } }
            : {})
        },
        reopened: true,
        startsWorkspace: true,
        ...(prompt.value ? { initialPrompt: prompt.value } : {})
      })
    }
    await submitQuick(quickAgent, {
      // Blank Terminal is the setup-only create: no agent, and no extra shell beside setup.
      setupOnly: quickAgent === null && !terminalCommand,
      ...(terminalCommand ? { terminalCommand } : {}),
      launchChoice: launchSelection.choice,
      // Background creation and Retry keep the same authority as the palette selection.
      targetGuard: forkComposerTargetGuard(modalData),
      ...createOptions,
      openForm,
      onLegacyPreparationFailure: (error) => {
        if (isSubmissionCancelled()) {
          return
        }
        toast.error(getWorkspaceCreateErrorToastMessage(formatWorkspaceCreateError(error)), {
          action: {
            label: translate('auto.lib.composerCreateHandoff.reopen', 'Reopen'),
            onClick: () => {
              if (createOptions?.onReopen()) {
                return
              }
              if (!isSubmissionCancelled() && useAppStore.getState().activeModal === 'none') {
                openForm()
              }
            }
          }
        })
      },
      ...readPickerInputs()
    })
  }, [
    prompt.value,
    composerRef,
    createDisabled,
    quickAgent,
    terminalCommand,
    launchSelection.choice,
    submitQuick,
    readPickerInputs,
    readCreateOptions,
    isSubmissionCancelled,
    modalData,
    readResume
  ])
  const submission = useCreateAfterEmojiShortcodes(
    cardProps,
    createDisabled,
    startsThread ? page.start : createNow,
    modalData.prefilledNameShortcodes,
    () => {
      const sent = taskBox?.submitted?.current
      return (
        (quickAgent === null && !page.talksToContact) ||
        !taskBox ||
        !sent ||
        sameNativeChatComposerDraftContent(sent, readNativeChatComposerDraft(taskBox.draftScopeKey))
      )
    }
  )
  useComposerAutoSubmit({
    modalData,
    createDisabled: submission.createBlocked,
    create: createNow,
    target: cardProps
  })
  const busy = cardProps.creating || page.handingOver || submission.waiting
  useEffect(() => onBusyChange?.(busy), [busy, onBusyChange])
  // After "Create more" the form is empty, though it differs from what the dialog opened with.
  const losesDraft = typed && hasComposerModalUnsavedDraft(cardProps, {}, pickerDraft)
  useEffect(() => onUnsavedDraftChange?.(losesDraft), [losesDraft, onUnsavedDraftChange])
  return {
    agent,
    typed,
    page,
    submission,
    addProject,
    addingProject,
    folder,
    setFolder,
    runOn: noProject.runOn
  }
}
