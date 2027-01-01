import { useCallback, type MutableRefObject } from 'react'
import {
  ORCA_BROWSER_FOCUS_REQUEST_EVENT,
  queueBrowserFocusRequest
} from '@/lib/browser/navigation/browser-focus'
import {
  returnsToFieldOutsideBrowser,
  usePaletteFallbackFocus
} from '@/components/cmd-j/palette-focus-restore-target'

type CloseFocusRefs = {
  skipRestoreFocusRef: { current: boolean }
  previousActiveTabTypeRef: { current: string | null }
  previousBrowserPageIdRef: { current: string | null }
  previousBrowserFocusTargetRef: { current: 'address-bar' | 'webview' | null }
  previousFocusElementRef: { current: HTMLElement | null }
  previousWorktreeIdRef: { current: string | null }
}

export function useWorktreeJumpPaletteCloseFocus(args: {
  fallbackFocusOuterFrameRef: MutableRefObject<number | null>
  fallbackFocusInnerFrameRef: MutableRefObject<number | null>
  closeModal: () => void
  refs: CloseFocusRefs
}) {
  const {
    skipRestoreFocusRef,
    previousActiveTabTypeRef,
    previousBrowserPageIdRef,
    previousBrowserFocusTargetRef,
    previousFocusElementRef,
    previousWorktreeIdRef
  } = args.refs
  const { closeModal } = args
  const focusFallbackSurface = usePaletteFallbackFocus(
    args.fallbackFocusOuterFrameRef,
    args.fallbackFocusInnerFrameRef
  )
  const requestBrowserFocus = useCallback(
    (detail: { pageId: string; target: 'webview' | 'address-bar' }) => {
      queueBrowserFocusRequest(detail)
      window.dispatchEvent(new CustomEvent(ORCA_BROWSER_FOCUS_REQUEST_EVENT, { detail }))
    },
    []
  )
  const handleOpenChange = useCallback(
    (open: boolean) => {
      if (open) {
        return
      }
      closeModal()
      if (skipRestoreFocusRef.current) {
        return
      }
      const browserFocusTarget = previousBrowserFocusTargetRef.current
      if (
        previousActiveTabTypeRef.current === 'browser' &&
        previousBrowserPageIdRef.current &&
        browserFocusTarget !== null &&
        !returnsToFieldOutsideBrowser(browserFocusTarget, previousFocusElementRef.current)
      ) {
        requestBrowserFocus({
          pageId: previousBrowserPageIdRef.current,
          target: browserFocusTarget
        })
        return
      }
      if (previousWorktreeIdRef.current) {
        focusFallbackSurface(previousFocusElementRef.current)
      }
    },
    [
      closeModal,
      focusFallbackSurface,
      previousActiveTabTypeRef,
      previousBrowserFocusTargetRef,
      previousBrowserPageIdRef,
      previousFocusElementRef,
      previousWorktreeIdRef,
      requestBrowserFocus,
      skipRestoreFocusRef
    ]
  )
  return { focusFallbackSurface, requestBrowserFocus, handleOpenChange }
}
