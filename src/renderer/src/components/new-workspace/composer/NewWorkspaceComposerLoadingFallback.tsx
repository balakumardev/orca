import React from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import { composerAutoSubmitDialogProps } from '../composer-auto-submit-open'
import type { ComposerModalData } from './composer-modal-data'

/** Focus-owning dialog shell shown while the lazy Create modal chunk loads so keystrokes never leak into a focused terminal. */
export function NewWorkspaceComposerLoadingFallback(): React.JSX.Element {
  const t = useTranslate()
  const closeModal = appStoreActions.closeModal
  // A hidden Cmd+J open must cast nothing while the chunk loads, as the resolved dialog does.
  const modalData: ComposerModalData | undefined = useAppStoreKey('modalData')
  const { dialog, content } = composerAutoSubmitDialogProps(modalData)

  return (
    <Dialog open {...dialog} onOpenChange={(open) => !open && closeModal()}>
      <DialogContent
        {...content}
        className="flex max-h-[min(85vh,720px)] flex-col overflow-hidden sm:max-w-lg"
        onOpenAutoFocus={(event) => {
          // Focus the dialog surface rather than the Close button so early Enter/Space never dismisses it.
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) {
            event.currentTarget.focus({ preventScroll: true })
          }
        }}
        onCloseAutoFocus={(event) => {
          // Avoid bouncing focus back to the terminal when unmounting for the resolved modal.
          if (useAppStore.getState().activeModal === 'new-workspace-composer') {
            event.preventDefault()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {t('auto.components.NewWorkspaceComposerModal.createWorkspace', 'Create workspace')}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {t(
              'components.newWorkspace.createDescription',
              'Choose the project and workspace name. Select an agent if you want to start one.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div
          aria-busy="true"
          className="flex min-h-[120px] items-center justify-center py-6 text-muted-foreground"
        >
          <LoadingSpinner className="size-4" />
        </div>
      </DialogContent>
    </Dialog>
  )
}
