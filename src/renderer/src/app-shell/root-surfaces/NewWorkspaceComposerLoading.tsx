import { useRef } from 'react'
import { returnFocusFromBody } from '@/components/languages/focus-return'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { appStoreActions } from '@/store/actions'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { composerAutoSubmitDialogProps } from '@/components/new-workspace/composer-auto-submit-open'
import type { ComposerModalData } from '@/components/new-workspace/composer/composer-modal-data'

// Own focus during a cold import so typing cannot reach the underlying terminal.
export function NewWorkspaceComposerLoading({
  opener
}: {
  opener: HTMLElement | null
}): React.JSX.Element {
  const t = useTranslate()
  // A hidden Cmd+J open must cast nothing while the composer chunk loads, as the resolved dialog does.
  const modalData: ComposerModalData | undefined = useAppStoreKey('modalData')
  const autoSubmit = composerAutoSubmitDialogProps(modalData)
  const dismissedRef = useRef(false)
  const handleDismiss = (): void => {
    dismissedRef.current = true
    appStoreActions.closeModal()
  }
  return (
    <Dialog
      open
      {...autoSubmit.dialog}
      onOpenChange={(open) => !open && handleDismiss()}
    >
      <DialogContent
        {...autoSubmit?.content}
        showCloseButton={false}
        aria-describedby={undefined}
        aria-busy="true"
        onCloseAutoFocus={(event) => {
          if (useAppStore.getState().activeModal === 'new-workspace-composer') {
            event.preventDefault()
          } else if (dismissedRef.current) {
            returnFocusFromBody(opener)
          }
        }}
      >
        <div className="flex items-center gap-2">
          <LoadingSpinner className="size-4" />
          <DialogTitle>
            {t('auto.components.NewWorkspaceComposerModal.createWorkspace', 'Create workspace')}
          </DialogTitle>
        </div>
      </DialogContent>
    </Dialog>
  )
}
