import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { composerAutoSubmitDialogProps } from '@/components/new-workspace/composer-auto-submit-open'
import type { ComposerModalData } from '@/components/new-workspace/composer/composer-modal-data'
import { appStoreActions } from '@/store/actions'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'

// Own focus during a cold import so typing cannot reach the underlying terminal.
export function WorkspaceDialogLoading({
  modal
}: {
  modal: 'worktree-palette' | 'new-workspace-composer'
}): React.JSX.Element {
  const t = useTranslate()
  // A hidden Cmd+J open must cast nothing while the chunk loads, as the resolved dialog does.
  const modalData: ComposerModalData | undefined = useAppStoreKey('modalData')
  const { dialog, content } =
    modal === 'new-workspace-composer'
      ? composerAutoSubmitDialogProps(modalData)
      : { dialog: { modal: true }, content: {} }
  return (
    <Dialog open {...dialog} onOpenChange={(open) => !open && appStoreActions.closeModal()}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        aria-busy="true"
        {...content}
        onCloseAutoFocus={(event) => {
          if (useAppStore.getState().activeModal === modal) {
            event.preventDefault()
          }
        }}
      >
        <div className="flex items-center gap-2">
          <LoadingSpinner className="size-4" />
          <DialogTitle>
            {modal === 'worktree-palette'
              ? t('auto.components.WorktreeJumpPalette.4ee378034d', 'Jump to...')
              : t('auto.components.NewWorkspaceComposerModal.createWorkspace', 'Create workspace')}
          </DialogTitle>
        </div>
      </DialogContent>
    </Dialog>
  )
}
