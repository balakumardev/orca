import PaletteFilterChips from '@/components/cmd-j/PaletteFilterChips'
import type { WorktreeJumpPaletteController } from './use-worktree-jump-palette-controller'
import type { useWorktreeJumpPaletteNameStep } from './use-worktree-jump-palette-name-step'
import { WorktreeJumpPaletteNameStepPanel } from './worktree-jump-palette-name-step-panel'

/** The name step replaces the filters; while showing only bots the chips would edit a filter that isn't applied. */
export function WorktreeJumpPaletteChipsSlot({
  controller,
  nameStep,
  onFilterChange
}: {
  controller: WorktreeJumpPaletteController
  nameStep: ReturnType<typeof useWorktreeJumpPaletteNameStep>
  onFilterChange: (filter: typeof controller.filter) => void
}): React.JSX.Element | null {
  if (nameStep.step) {
    return <WorktreeJumpPaletteNameStepPanel step={nameStep.step} />
  }
  if (controller.botScope.scoped) {
    return null
  }
  return (
    <PaletteFilterChips
      model={controller.filterModel}
      filter={controller.filter}
      onFilterChange={(filter) => {
        onFilterChange(filter)
        controller.focusPaletteInput()
      }}
    />
  )
}
