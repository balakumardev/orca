import type { ComposerModalData } from './composer-modal-data'
import { paletteProjectCreateGuard } from '@/components/cmd-j/palette-project-create-composer'

/**
 * Background creation and Retry keep the same authority as the palette selection that opened the dialog.
 */
export function forkComposerTargetGuard(
  modalData: ComposerModalData
): ReturnType<typeof paletteProjectCreateGuard> | undefined {
  return modalData.autoSubmit ? paletteProjectCreateGuard(modalData.autoSubmitHost) : undefined
}
