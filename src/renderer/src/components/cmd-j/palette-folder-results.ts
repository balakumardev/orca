import type { FolderSearchEntry } from '../../../../shared/folder-search-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { getRuntimePathBasename } from '../../../../shared/file-access/cross-platform-path'
import { encodePaletteIdentity } from '../../../../shared/palette-match/palette-ranking'
import type { PaletteDocumentRank } from '../../../../shared/palette-match/palette-document'
import { matchPaletteExtraFields, type PaletteExtraResult } from './palette-extra-results'
import { orderRankedFolders } from './palette-folder-ranking'
import { PALETTE_SECTION_RENDER_CAP } from './palette-section-render-cap'

/** The section previews the best matches first; remaining matches reveal behind "N more". */
export const FOLDER_SECTION_PREVIEW_LIMIT = 6
export const FOLDER_SECTION_MAX_RESULTS = PALETTE_SECTION_RENDER_CAP

export function folderPaletteEntryId(entry: FolderSearchEntry): string {
  // The same path on two computers is two destinations; keep existing local row identities.
  return entry.executionHostId && entry.executionHostId !== LOCAL_EXECUTION_HOST_ID
    ? encodePaletteIdentity([entry.executionHostId, entry.path])
    : entry.path
}

export function folderParentPath(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  return trimmed
    .slice(0, trimmed.length - getRuntimePathBasename(trimmed).length)
    .replace(/[\\/]+$/, '')
}

type RankedFolder = {
  entry: FolderSearchEntry
  rank: PaletteDocumentRank
  order: number
  identity: string
  path: string
  hostKey: string
  title: string
  titleRanges: PaletteExtraResult['titleRanges']
}

/** Name is primary, parent path and visible host chip label are secondary, so "tachyon factors" finds it. */
export function buildFolderPaletteResults(
  entries: readonly FolderSearchEntry[],
  query: string,
  actions: {
    onOpen: (entry: FolderSearchEntry) => void
    /** Cmd/Ctrl+Enter; offered only on an untracked git root, the one folder a project can be added from at once. */
    onNewWorktree?: (entry: FolderSearchEntry) => void
    /** Host label rendered on the row's host chip; omitted when no host chip is shown. */
    hostLabel?: (entry: FolderSearchEntry) => string | undefined
    /** Row ornaments (icon, parent path) stay with the React code. */
    decorate: (
      entry: FolderSearchEntry
    ) => Pick<PaletteExtraResult, 'leading' | 'line' | 'trailing'>
  },
  rowLimit = FOLDER_SECTION_PREVIEW_LIMIT
): PaletteExtraResult[] {
  const ranked: RankedFolder[] = []
  entries.forEach((entry, order) => {
    const name = getRuntimePathBasename(entry.path)
    const identity = folderPaletteEntryId(entry)
    const host = actions.hostLabel?.(entry)?.trim()
    const match = matchPaletteExtraFields(
      identity,
      [
        { id: 'name', text: name, role: 'primary' },
        { id: 'path', text: folderParentPath(entry.path), role: 'secondary' },
        ...(host ? [{ id: 'host', text: host, role: 'secondary' as const }] : [])
      ],
      query
    )
    if (!match) {
      return
    }
    ranked.push({
      entry,
      rank: match.rank,
      order,
      identity,
      path: entry.path,
      hostKey: entry.executionHostId ?? LOCAL_EXECUTION_HOST_ID,
      title: name,
      titleRanges: match.rangesByField.get('name') ?? []
    })
  })
  const ordered = orderRankedFolders(ranked)
  // The match only orders the rows inside this section. Giving the palette a rank or a quality would let a
  // folder lead the list or take Enter ahead of workspaces and actions, so the rows go in unranked, in this order.
  return ordered.slice(0, rowLimit).map(({ entry, identity, title, titleRanges }, order) => ({
    id: identity,
    title,
    titleRanges,
    rank: null,
    qualityClass: null,
    lastActiveAt: null,
    order,
    ...actions.decorate(entry),
    onSelect: () => actions.onOpen(entry),
    ...(entry.kind === 'git-root' && actions.onNewWorktree
      ? { onModEnter: () => actions.onNewWorktree?.(entry) }
      : {})
  }))
}
