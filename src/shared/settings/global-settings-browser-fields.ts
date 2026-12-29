import type { ExecutionHostId } from '../execution-host/execution-host'
import type { BrowserProfileScope } from '../browser/profiles/browser-profile-scope'

export type BrowserSettingsFields = {
  /** Browser profile new tabs in a workspace use; missing = 'shared' (the Default profile). */
  browserProfileScope?: BrowserProfileScope
  /** Profile new tabs use per browser host when no repo/workspace profile applies; missing = Default. */
  browserDefaultProfileIdByHostId?: Partial<Record<ExecutionHostId, string>>
  /** Routes SSH-workspace browser pages through the workspace's SSH host; off = plain local browsing. */
  browserSshWorkspaceRoutingEnabled?: boolean
  /** Per-target opt-outs recorded from the routing error card's "Browse from this device instead". */
  browserSshWorkspaceRoutingDisabledTargetIds?: string[]
  /** Targets whose forwarding preflight the user overrode via "Try anyway" (e.g. PermitOpen allows their sites); skips the probe, never changes egress. */
  browserSshWorkspaceRoutingProbeSkippedTargetIds?: string[]
}
