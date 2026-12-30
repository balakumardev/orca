let backendMainWindowLoadedListener: (() => void) | null = null

export function setBackendMainWindowLoadedListener(listener: (() => void) | null): void {
  backendMainWindowLoadedListener = listener
}

export function notifyBackendMainWindowLoaded(): void {
  backendMainWindowLoadedListener?.()
}
