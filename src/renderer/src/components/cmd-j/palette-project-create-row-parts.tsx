import type React from 'react'
import { GitBranchPlus } from 'lucide-react'
import { paletteKindIconClass } from './palette-kind-tones'

export function PaletteProjectCreateLeading(): React.JSX.Element {
  return (
    <span className="flex h-5 w-4 items-center justify-center">
      <GitBranchPlus
        className={`size-3.5 ${paletteKindIconClass('project-create')}`}
        aria-hidden="true"
      />
    </span>
  )
}
