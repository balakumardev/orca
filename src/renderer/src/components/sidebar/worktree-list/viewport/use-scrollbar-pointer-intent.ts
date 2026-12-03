import { useCallback, type PointerEvent } from 'react'

/** A pointer down on the native scrollbar is a direct scroll intent, not something a reveal scheduled. */
export function useScrollbarPointerIntent(
  markDirectScrollInput: () => void
): (event: PointerEvent<HTMLDivElement>) => void {
  return useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const scrollbarWidth = event.currentTarget.offsetWidth - event.currentTarget.clientWidth
      if (scrollbarWidth <= 0) {
        return
      }
      const rect = event.currentTarget.getBoundingClientRect()
      if (event.clientX >= rect.right - scrollbarWidth) {
        markDirectScrollInput()
      }
    },
    [markDirectScrollInput]
  )
}
