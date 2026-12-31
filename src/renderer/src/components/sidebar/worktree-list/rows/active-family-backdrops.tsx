import React from 'react'
import type { VirtualItem } from '@tanstack/react-virtual'
import { cn } from '@/lib/class-names'
import { isLiftedRowKey } from '@/lib/list-interaction/lifted-virtual-rows'
import { folderWorkspaceToWorktree } from '../../../../../../shared/folder-workspaces/folder-workspace-worktree'
import { isActiveSidebarWorkspace } from '../../../../../../shared/sidebar-list/selection/active-workspace'
import { getWorktreeHostIdentity } from '../../../../../../shared/worktree/host-qualified-identity'
import { isWorkspaceItemRow } from '../listing/renderable-rows'
import { getWorktreeVirtualRowTransform } from '../viewport/virtual-rows'
import { getRenderRowKey } from '../listing/render-row'
import type { WorktreeVirtualRowContext } from './virtual-row-dispatch'

/** Paint one continuous backdrop per visible active family so virtual row boundaries never show seams. */
export function renderActiveFamilyBackdrops(
  ctx: WorktreeVirtualRowContext,
  virtualItems: readonly VirtualItem[]
): React.JSX.Element[] | null {
  if (ctx.activeFamilyRoots.size === 0 || virtualItems.length === 0) {
    return null
  }
  const backdrops: React.JSX.Element[] = []
  for (const root of ctx.activeFamilyRoots) {
    const rootFrame = ctx.projection.frames[root]
    const rootRow = ctx.renderRows[root]
    if (!rootFrame || !rootRow) {
      continue
    }
    let first: VirtualItem | null = null
    let last: VirtualItem | null = null
    for (const vItem of virtualItems) {
      if (vItem.index < root) {
        continue
      }
      if (vItem.index > rootFrame.end) {
        break
      }
      if (!first && !isLiftedRowKey(vItem.key)) {
        first = vItem
      }
      last = vItem
    }
    if (!first || !last) {
      continue
    }
    const isClosed = rootFrame.end === root
    const includesTop = first.index === root
    const includesBottom = last.index === rootFrame.end
    const lastFrame = ctx.projection.frames[last.index]
    const top = first.start
    const height = Math.max(0, last.end - top - (includesBottom ? lastFrame.after : 0))
    const familyHidden = ctx.hiddenDragRanges.some(({ start, end }) => root >= start && root <= end)
    const rootKey = rootRow.type === 'item' ? getWorktreeHostIdentity(rootRow.worktree) : null
    const rootPreviewOffset =
      (rootKey
        ? ctx.worktreeDragState.previewOffsetsByWorktreeId.get(
            ctx.dragUnitsByRow.get(root)?.identity ?? rootKey
          )
        : 0) ?? 0
    const familyVariant =
      isWorkspaceItemRow(rootRow) &&
      isActiveSidebarWorkspace(
        rootRow.type === 'item'
          ? rootRow.worktree
          : folderWorkspaceToWorktree(rootRow.folderWorkspace),
        {
          worktreeId: ctx.item.activeWorktreeId,
          hostId: ctx.item.activeWorkspaceExecutionHostId
        }
      )
        ? ctx.item.getActiveSurfaceVariant(rootRow)
        : 'primary'
    backdrops.push(
      <div
        key={`family-backdrop:${getRenderRowKey(rootRow)}`}
        aria-hidden="true"
        data-worktree-family-segment={familyVariant}
        data-worktree-card-v2={ctx.newCardStyleV2 ? '' : undefined}
        data-worktree-family-closed={isClosed ? '' : undefined}
        className={cn(
          'pointer-events-none absolute top-0 border-x',
          familyHidden && 'opacity-0',
          includesTop && 'rounded-t-lg border-t',
          includesBottom && 'rounded-b-lg border-b',
          ctx.worktreeDragState.draggingWorktreeId !== null &&
            'transition-transform duration-150 ease-out will-change-transform'
        )}
        style={{
          left: rootFrame.left + 4,
          right: rootFrame.right,
          height,
          transform: getWorktreeVirtualRowTransform(top, rootPreviewOffset)
        }}
      />
    )
  }
  return backdrops.length > 0 ? backdrops : null
}
