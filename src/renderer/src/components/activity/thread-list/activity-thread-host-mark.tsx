import React from 'react'
import { DashboardHostBadge } from '@/components/dashboard/board/DashboardHostBadge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { runtimeEnvironmentIdUnlessTwin } from '@/lib/workspace/ownership/resolve-owner'
import { selectExecutionHostDisplayLabel } from '@/runtime/hosts/display/execution-host-display-label'
import { useAppStore } from '@/store/index'
import {
  useWslHostDistro,
  WslHostMark,
  wslHostRunsOnLabel
} from '@/components/wsl-host-mark/WslHostMark'
import {
  isUnresolvedOwnerHostId,
  parseExecutionHostId,
  toRuntimeExecutionHostId,
  toSshExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { AgentPaneThread } from '../threads/activity-thread-types'

type ActivityThreadHost = { kind: 'ssh' | 'remote'; hostId: ExecutionHostId }

/**
 * The sidebar workspace card's host rule (`use-worktree-card-foundation.ts`): an SSH project, or a
 * paired server named by the worktree's runtime owner or the project's own host. Never the focused
 * host: a row that names no host is this machine's, so a focused server must not mark local rows.
 */
export function activityThreadHost(thread: AgentPaneThread): ActivityThreadHost | null {
  const { worktree, repo } = thread
  if (repo?.connectionId) {
    return { kind: 'ssh', hostId: toSshExecutionHostId(repo.connectionId) }
  }
  const repoHost = parseExecutionHostId(repo?.executionHostId)
  const environmentId =
    worktree.runtimeOwnerEnvironmentId ??
    (repoHost?.kind === 'runtime' ? repoHost.environmentId : null)
  if (!environmentId) {
    return null
  }
  const hostId = toRuntimeExecutionHostId(environmentId)
  return isUnresolvedOwnerHostId(hostId) ? null : { kind: 'remote', hostId }
}

/** A tiny server (or WSL penguin) icon beside the workspace name; its tooltip names the host. Nothing for a local row. */
export function ActivityThreadHostMark({
  thread
}: {
  thread: AgentPaneThread
}): React.JSX.Element | null {
  const t = useTranslate()
  const worktreeId = thread.worktree.id
  const host = activityThreadHost(thread)
  const hostId = host?.hostId ?? null
  const hostLabel = useAppStore((state) =>
    host
      ? selectExecutionHostDisplayLabel(state, host.hostId, {
          sshEnvironmentId:
            host.kind === 'ssh' ? runtimeEnvironmentIdUnlessTwin(state, worktreeId) : null
        })
      : ''
  )
  const wslDistro = useWslHostDistro(host?.kind === 'remote' ? hostId : null)
  if (!host) {
    return null
  }
  if (wslDistro) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex shrink-0">
            <WslHostMark distro={wslDistro} withTooltip={false} className="[&>svg]:size-3" />
          </span>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          {wslHostRunsOnLabel(wslDistro, t)}
        </TooltipContent>
      </Tooltip>
    )
  }
  return (
    <DashboardHostBadge hostKind={host.kind} executionHostId={host.hostId} hostLabel={hostLabel} />
  )
}
