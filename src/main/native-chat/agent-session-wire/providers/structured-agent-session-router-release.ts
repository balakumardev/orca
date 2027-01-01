import {
  acknowledgeSessionRouteRelease,
  type SessionRoute
} from './structured-agent-session-acquisition-route'
import type { StructuredAgentSessionAcquisitionReceipt } from '../startup/structured-agent-session-startup-attempt-contract'

export function acknowledgeSessionReleaseForRoutes(
  routes: Map<string, SessionRoute>,
  stoppedAcquisition: (sessionId: string) => StructuredAgentSessionAcquisitionReceipt | undefined,
  sessionId: string,
  acquisition?: StructuredAgentSessionAcquisitionReceipt
): void {
  acknowledgeSessionRouteRelease(routes, stoppedAcquisition, sessionId, acquisition)
}
