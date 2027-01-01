import type { ComposerModalData } from '@/components/new-workspace/composer/composer-modal-data'
import React, { Suspense, useState } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { DirectWorkItemSetupDialog } from '@/components/new-workspace/composer/composer-lazy-dialogs'
import { NewWorkspaceComposerDialog } from '@/components/new-workspace/composer/NewWorkspaceComposerDialog'
import { appStoreActions } from '@/store/actions'
import { NewWorkspaceComposerBody } from '@/components/start-page/NewWorkspaceComposerBody'
import {
  composerAutoSubmitDialogProps,
  composerBodyKey
} from '@/components/new-workspace/composer-auto-submit-open'
import { useComposerSubmissionCancellation } from '@/components/new-workspace/use-composer-submission-cancellation'

export default function NewWorkspaceComposerModal({
  opener
}: {
  opener?: HTMLElement | null
}): React.JSX.Element | null {
  const visible = useAppStoreKey('activeModal', (s) => s === 'new-workspace-composer')
  const modalData: ComposerModalData | undefined = useAppStoreKey('modalData')

  if (!visible) {
    return null
  }
  if (modalData?.directSetup) {
    return (
      <Suspense fallback={null}>
        <DirectWorkItemSetupDialog key={modalData.directSetup.id} request={modalData.directSetup} />
      </Suspense>
    )
  }

  return (
    <ComposerModalBody
      key={composerBodyKey(modalData)}
      modalData={modalData ?? {}}
      opener={opener}
      onClose={appStoreActions.closeModal}
    />
  )
}

function ComposerModalBody({
  modalData,
  opener,
  onClose
}: {
  modalData: ComposerModalData
  opener: HTMLElement | null | undefined
  onClose: () => void
}): React.JSX.Element {
  // The cancellation owner survives async handoff with the hidden form's original authority.
  const { handleDismiss, isSubmissionCancelled } = useComposerSubmissionCancellation(
    modalData,
    onClose
  )
  // The Cmd+J name step has this dialog press its own Create out of sight (see the props).
  const { dialog, content } = composerAutoSubmitDialogProps(modalData)
  const [hasUnsavedDraft, setHasUnsavedDraft] = useState(false)

  return (
    <NewWorkspaceComposerDialog
      opener={opener}
      hasUnsavedDraft={hasUnsavedDraft}
      onDismiss={handleDismiss}
      wasDismissed={isSubmissionCancelled}
      dialog={dialog}
      content={content}
    >
      <NewWorkspaceComposerBody
        modalData={modalData}
        onClose={onClose}
        isSubmissionCancelled={isSubmissionCancelled}
        onUnsavedDraftChange={setHasUnsavedDraft}
      />
    </NewWorkspaceComposerDialog>
  )
}
