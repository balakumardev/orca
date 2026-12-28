import * as sourceUpdate from '../../../updater/custom/source-update-chat-work'
import {
  acquireSessionRoute,
  type SessionRoute
} from './structured-agent-session-acquisition-route'

type AcquireInput = Parameters<typeof acquireSessionRoute>[0]
type AgentRegistration = Parameters<typeof acquireSessionRoute>[1]

export const routedSourceUpdate = {
  /** Acquisitions are fenced so a source update cannot start a provider underneath them. */
  acquire(
    input: AcquireInput,
    registration: AgentRegistration,
    routes: Map<string, SessionRoute>,
    isClosed: () => boolean
  ): ReturnType<typeof acquireSessionRoute> {
    return sourceUpdate.start(() => acquireSessionRoute(input, registration, routes, isClosed))
  },
  /** Other adapter operations that may prepare a provider are fenced the same way. */
  start<T>(run: () => Promise<T> | undefined, unavailable?: string): Promise<T> {
    return sourceUpdate.start(run, unavailable)
  }
}

export function routeHasOwnedAcquisition(
  routes: Map<string, SessionRoute>,
  sessionId: string
): boolean {
  const route = routes.get(sessionId)
  return (
    ((route?.state === 'stopped' || route?.state === 'kill-delivered') && !!route.acquisition) ||
    route?.registration.adapter.hasOwnedAcquisition?.(sessionId) === true
  )
}

export function routeStoppedAcquisition(routes: Map<string, SessionRoute>, sessionId: string) {
  const route = routes.get(sessionId)
  return route?.state === 'stopped' || route?.state === 'kill-delivered'
    ? route.acquisition
    : undefined
}
