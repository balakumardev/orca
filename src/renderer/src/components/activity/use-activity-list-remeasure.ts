import { useLayoutEffect, useRef } from 'react'
import type { Virtualizer } from '@tanstack/react-virtual'
import { useActivityDescriptionVisible } from './activity-description-visibility'

/** Row heights differ between densities and with the description shown; drop stale measurements on toggle (not on mount). */
export function useActivityListRemeasure(
  virtualizer: Pick<
    Virtualizer<HTMLDivElement, Element>,
    'measure' | 'measureElement' | 'elementsCache'
  >,
  compactMode: boolean
): void {
  const showDescription = useActivityDescriptionVisible()
  const measuredRef = useRef({ compactMode, showDescription })
  useLayoutEffect(() => {
    const measured = measuredRef.current
    if (measured.compactMode === compactMode && measured.showDescription === showDescription) {
      return
    }
    measuredRef.current = { compactMode, showDescription }
    virtualizer.measure()
    // Re-measure mounted rows now, before paint: ResizeObserver would otherwise leave
    // the old cache or estimates in place until a later frame.
    for (const element of virtualizer.elementsCache.values()) {
      if (element.isConnected) {
        virtualizer.measureElement(element)
      }
    }
  }, [virtualizer, compactMode, showDescription])
}
