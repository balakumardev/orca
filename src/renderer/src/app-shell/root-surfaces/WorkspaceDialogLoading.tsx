import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { composerAutoSubmitDialogProps } from '@/components/new-workspace/composer-auto-submit-open'
import type { ComposerModalData } from '@/components/new-workspace/composer/composer-modal-data'
import { useTranslate } from '@/i18n/use-translate'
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
  const { dialog, content } = composerAutoSubmitDialogProps(
    modal === 'new-workspace-composer' ? modalData : undefined
  )
  return (
    <Dialog open {...dialog} onOpenChange={(open) => !open && appStoreActions.closeModal()}>
      <DialogContent
        {...content}
        showCloseButton={false}
        aria-describedby={undefined}
        aria-busy="true"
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
