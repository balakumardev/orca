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
  getSettingsFocusedExecutionHostId,
  getWorktreeExecutionHostId,
  parseRoutableExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { AgentPaneThread } from '../threads/activity-thread-types'

type ActivityHostMarkKind = 'ssh' | 'remote'

// A local row gets no mark: it is the common case, and the row is already crowded.
function activityHostMarkKind(hostId: ExecutionHostId): ActivityHostMarkKind | null {
  const kind = parseRoutableExecutionHostId(hostId)?.kind
  return kind === 'ssh' ? 'ssh' : kind === 'runtime' ? 'remote' : null
}

/** A tiny server (or WSL penguin) icon beside the workspace name; its tooltip names the host. Nothing for a local row. */
export function ActivityThreadHostMark({
  thread
}: {
  thread: AgentPaneThread
}): React.JSX.Element | null {
  const t = useTranslate()
  const worktreeId = thread.worktree.id
  // Same owner the row's click and Jump route to, including the focused-host fallback for hostless rows.
  const hostId = useAppStore((state) =>
    getWorktreeExecutionHostId(
      thread.worktree,
      thread.repo ?? undefined,
      getSettingsFocusedExecutionHostId(state.settings)
    )
  )
  const kind = activityHostMarkKind(hostId)
  const hostLabel = useAppStore((state) =>
    kind
      ? selectExecutionHostDisplayLabel(state, hostId, {
          sshEnvironmentId:
            kind === 'ssh' ? runtimeEnvironmentIdUnlessTwin(state, worktreeId) : null
        })
      : ''
  )
  const wslDistro = useWslHostDistro(kind === 'remote' ? hostId : null)
  if (!kind) {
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
  return <DashboardHostBadge hostKind={kind} executionHostId={hostId} hostLabel={hostLabel} />
}
