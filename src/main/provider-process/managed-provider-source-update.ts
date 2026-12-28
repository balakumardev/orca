import { assertSourceUpdateSessionStartAllowed } from '../updater/custom/source-update-session-admission'
import { track } from '../updater/custom/source-update-chat-work'

/** Keeps provider spawns and exits visible to the fork's source-update fence and census. */
export const managedProviderSourceUpdate = {
  assertStartAllowed(): void {
    assertSourceUpdateSessionStartAllowed()
  },
  createExit(): PromiseWithResolvers<void> {
    const exit = Promise.withResolvers<void>()
    track(exit.promise)
    return exit
  }
}
