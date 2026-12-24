import React, { useRef } from 'react'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { dismissVisibleSparsePresetEditor } from '@/components/sparse/sparse-preset-draft'
import { getWorkspaceComposerInitialFocusTarget } from '@/lib/workspace/creation/workspace-composer-initial-focus'
import { composerAutoSubmitDialogProps } from '../composer-auto-submit-open'
import type { ComposerModalData } from './composer-modal-data'

export function ComposerAutoSubmitDialog({
  modalData,
  onDismiss,
  children
}: {
  modalData: ComposerModalData
  onDismiss: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const dialogRef = useRef<HTMLDivElement>(null)
  // The Cmd+J name step has this dialog press its own Create out of sight (see the props).
  const { dialog, content } = composerAutoSubmitDialogProps(modalData)
  return (
    <Dialog open {...dialog} onOpenChange={(open) => !open && onDismiss()}>
      <DialogContent
        ref={dialogRef}
        {...content}
        className="flex max-h-[min(85vh,720px)] flex-col overflow-hidden sm:max-w-lg"
        onEscapeKeyDown={(event) => {
          if (dismissVisibleSparsePresetEditor(dialogRef.current)) {
            event.preventDefault()
          }
        }}
        onOpenAutoFocus={(event) => {
          // Override Radix’s first-tabbable close button with the name/source field for immediate typing.
          event.preventDefault()
          const content = event.currentTarget as HTMLElement
          getWorkspaceComposerInitialFocusTarget(content)?.focus({ preventScroll: true })
        }}
      >
        {children}
      </DialogContent>
    </Dialog>
  )
}
