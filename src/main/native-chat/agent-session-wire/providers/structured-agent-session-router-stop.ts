import type { StructuredAgentSessionAdapter as Adapter } from './structured-agent-session-adapter'
import { stopSessionRoute, type SessionRoute } from './structured-agent-session-acquisition-route'

export async function stopRoutedSession(
  routes: Map<string, SessionRoute>,
  releaseAcquisition: (input: { sessionId: string }) => Promise<boolean>,
  sessionId: string,
  stop: (adapter: Adapter) => Promise<boolean> | undefined
): Promise<boolean> {
  const route = routes.get(sessionId)
  if (!route) {
    return false
  }
  if (route.state === 'acquiring') {
    return releaseAcquisition({ sessionId })
  }
  return stopSessionRoute(route, () => stop(route.registration.adapter))
}
