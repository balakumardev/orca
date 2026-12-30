import { PINNED_GROUP_KEY } from '../../../../../../shared/sidebar-list/sections/group-keys'
import { isProjectTodosSlotRow, type RenderRow } from '../listing/render-row'
import {
  GROUP_HEADER_ROW_HEIGHT,
  getVirtualRowTransform,
  HOST_HEADER_ROW_HEIGHT
} from './virtual-sticky-header-indexes'

export {
  getActiveStickyHeaderIndex,
  getActiveStickyHeaderIndexForScroll,
  getActiveStickyIndexesForScroll,
  getPreviousStickyHeaderIndex,
  getStickyHeaderIndexes,
  getStickyHeaderRowProps,
  HOST_STICKY_PINNED_HEIGHT,
  extractWorktreeVirtualRowIndexes,
  type ActiveStickyIndexes,
  type StickyPushRange
} from './virtual-sticky-header-indexes'
export { getVirtualRowTransform }
export { GROUP_HEADER_ROW_HEIGHT, HOST_HEADER_ROW_HEIGHT }

export const WORKTREE_SIDEBAR_VIRTUAL_ROW_GAP = 0
const SECONDARY_GROUP_HEADER_TOP_MARGIN = 4
const IMPORTED_WORKTREES_LINE_ROW_HEIGHT = 36
const PENDING_CREATION_ROW_HEIGHT = 36
const FOLDER_WORKSPACE_ROW_HEIGHT = 64
const PROJECT_WINDOW_MARKER_ROW_HEIGHT = 36

export function shouldUseHeaderTopSpacing(args: {
  rows: readonly RenderRow[]
  index: number
  firstHeaderIndex: number
}): boolean {
  const previousRenderRow = args.rows[args.index - 1]
  const followsCollapsedPinnedHeader =
    previousRenderRow?.type === 'header' && previousRenderRow.key === PINNED_GROUP_KEY
  // Threads without a project come before the first heading.
  const followsCard = previousRenderRow?.type === 'folder-workspace'
  return (args.index !== args.firstHeaderIndex || followsCard) && !followsCollapsedPinnedHeader
}

export function estimateRenderRowSize(
  rows: readonly RenderRow[],
  index: number,
  firstHeaderIndex: number,
  _activeStickyHeaderIndex: number | null
): number {
  const row = rows[index]
  if (row?.type === 'host-header') {
    return (
      HOST_HEADER_ROW_HEIGHT +
      6 +
      (shouldUseHeaderTopSpacing({
        rows,
        index,
        firstHeaderIndex
      })
        ? SECONDARY_GROUP_HEADER_TOP_MARGIN
        : 0)
    )
  }
  if (row?.type === 'header') {
    return (
      GROUP_HEADER_ROW_HEIGHT +
      6 +
      (shouldUseHeaderTopSpacing({
        rows,
        index,
        firstHeaderIndex
      })
        ? SECONDARY_GROUP_HEADER_TOP_MARGIN
        : 0)
    )
  }
  if (row?.type === 'imported-worktrees-card' || row?.type === 'new-external-worktrees-inbox') {
    return IMPORTED_WORKTREES_LINE_ROW_HEIGHT + 6
  }
  // A TODO list renders taller than the pending-creation slot it borrows, so it is measured first.
  if (row && isProjectTodosSlotRow(row)) {
    return 88
  }
  if (row?.type === 'pending-creation') {
    return PENDING_CREATION_ROW_HEIGHT + 6
  }
  if (row?.type === 'folder-workspace') {
    return FOLDER_WORKSPACE_ROW_HEIGHT
  }
  if (row?.type === 'project-window-marker') {
    return PROJECT_WINDOW_MARKER_ROW_HEIGHT
  }
  return 116
}

export function getVirtualRowIndex(element: Element): number | null {
  const index = Number.parseInt(element.getAttribute('data-index') ?? '', 10)
  return Number.isNaN(index) ? null : index
}

export function getVirtualRowKey(element: Element): string | null {
  return element.getAttribute('data-worktree-virtual-row-key')
}

export function getWorktreeVirtualRowTransform(start: number, previewOffset: number): string {
  const base = getVirtualRowTransform(start)
  return previewOffset === 0 ? base : `${base} translateY(${previewOffset}px)`
}

type VirtualRowElementCache<TElement extends Element> = {
  elementsCache: Map<unknown, TElement>
  measureElement: (node: TElement | null) => void
}

export function pruneStaleVirtualRowElementCache<TElement extends Element>({
  activeRowKeys,
  virtualizer
}: {
  activeRowKeys: Pick<ReadonlySet<string>, 'has'>
  virtualizer: VirtualRowElementCache<TElement>
}): void {
  virtualizer.measureElement(null)
  for (const [key, element] of virtualizer.elementsCache) {
    const rowKey = String(key)
    if (activeRowKeys.has(rowKey) || element.isConnected) {
      continue
    }
    // Drop disconnected measured nodes after TanStack cleanup so their React fibers cannot retain old card scopes.
    virtualizer.elementsCache.delete(key)
  }
}
