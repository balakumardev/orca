import { useTranslate } from '@/i18n/use-translate'
import { ShortcutKeyCombo } from '../ui/ShortcutKeyCombo'
import { WorktreeJumpPaletteProjectCreateHint } from './worktree-jump-palette-project-create-hint'
import type { useWorktreeJumpPaletteProjectCreateShortcut } from './use-worktree-jump-palette-project-create-shortcut'

type ProjectCreate = ReturnType<typeof useWorktreeJumpPaletteProjectCreateShortcut>

/** Footer hint: task creation, the project-create shortcut, or the trailing shortcut chips. */
export function WorktreeJumpPaletteCreateHintSlot({
  modKey,
  selectedTask,
  projectCreate
}: {
  modKey: string
  selectedTask: boolean
  projectCreate: ProjectCreate
}): React.JSX.Element {
  const t = useTranslate()
  return selectedTask ? (
    <span
      data-slot="palette-footer-create-hint"
      className="hidden items-center gap-[3px] whitespace-nowrap @[441px]/palette:inline-flex"
    >
      <ShortcutKeyCombo keys={[modKey, 'Enter']} size="compact" />
      <span>{t('worktreeJumpPalette.taskCreate', 'Create workspace')}</span>
    </span>
  ) : (
    <WorktreeJumpPaletteProjectCreateHint
      modKey={modKey}
      rowProjectLabel={projectCreate.rowHintLabel}
      currentProjectLabel={projectCreate.currentHintLabel}
      folderAddsProject={projectCreate.folderAddsProject}
    />
  )
}
