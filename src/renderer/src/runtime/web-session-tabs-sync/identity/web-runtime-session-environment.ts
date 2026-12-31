import type { RuntimeRpcResponse } from '#shared/remote-runtime/rpc/runtime-rpc-envelope'
import { getRuntimeEnvironmentRevision } from '../../rpc/environment-revisions/runtime-environment-revision'
import type { WebSessionIntentOwner } from './web-session-intent-owner'
import { parseRelayedWslHostEnvironmentId } from '#shared/remote-runtime/relay/relayed-wsl-host-id'
import { callAcceptedServer } from '../../rpc/compatibility/too-old-servers'
import { hasRecentUserGestureFor } from '../../rpc/calls/runtime-rpc-background-read'

export function isWebRuntimeSessionActive(
  activeRuntimeEnvironmentId: string | null | undefined
): boolean {
  // Why: headless serve sessions are owned by the remote runtime, whether the client is web or desktop Electron.
  return Boolean(activeRuntimeEnvironmentId?.trim())
}

export function captureRuntimeEnvironmentCall(
  environmentId: string,
  expectedEnvironmentPairingRevision = getRuntimeEnvironmentRevision(environmentId),
  isCurrentOrOptions?:
    | (() => boolean)
    | {
        /** `background`: an automatic resend; it reaches only a host that runs anyway. */
        background?: boolean
      },
  expectedEnvironmentRuntimeId?: string
): (args: {
  method: string
  params?: unknown
  timeoutMs?: number
}) => Promise<RuntimeRpcResponse<unknown>> {
  // Its callers mix a person's acts (a tab move, a reopen, a terminal) with automatic reads, so it
  // decides as every other window call does: a click or key on this host as the act begins (when
  // it captures the call) is a person's. Only a relayed WSL host needs it said: main sends an
  // unmarked call to one its machine listed idle idle-passive.
  // Fork callers may pass an isCurrent guard positionally; upstream passes an options object.
  const isCurrent = typeof isCurrentOrOptions === 'function' ? isCurrentOrOptions : undefined
  const background =
    typeof isCurrentOrOptions === 'function' ? false : (isCurrentOrOptions?.background ?? false)
  const person =
    !background &&
    parseRelayedWslHostEnvironmentId(environmentId) !== null &&
    hasRecentUserGestureFor(environmentId)
  return (args) => {
    if (isCurrent?.() === false) {
      throw new Error('session_search_host_changed')
    }
    return callAcceptedServer({
      selector: environmentId,
      ...args,
      expectedEnvironmentPairingRevision,
      // Search callers retain the selected runtime through preparation and main-process queuing.
      ...(expectedEnvironmentRuntimeId ? { expectedEnvironmentRuntimeId } : {}),
      ...(background ? { background: true } : {}),
      ...(person ? { wake: true } : {})
    })
  }
}

export function captureWebSessionIntentOwner(environmentId: string): WebSessionIntentOwner {
  return {
    environmentId,
    pairingRevision: getRuntimeEnvironmentRevision(environmentId)
  }
}

export function matchesWebSessionIntentOwner(owner: WebSessionIntentOwner): boolean {
  return getRuntimeEnvironmentRevision(owner.environmentId) === owner.pairingRevision
}
