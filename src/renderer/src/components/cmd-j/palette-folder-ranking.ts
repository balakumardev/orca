import {
  comparePaletteDocumentRank,
  type PaletteDocumentRank
} from '#shared/palette-match/palette-document'

export type FolderRankingCandidate = {
  rank: PaletteDocumentRank
  order: number
  identity: string
  path: string
  hostKey: string
}

/** True when any directory segment in the path is a dotfolder (excluding `.` and `..`). */
export function hasHiddenFolderSegment(path: string): boolean {
  return path
    .split(/[\\/]+/)
    .some((segment) => segment.startsWith('.') && segment !== '.' && segment !== '..')
}

function interleaveByHost<T extends FolderRankingCandidate>(group: readonly T[]): T[] {
  const buckets = new Map<string, T[]>()
  for (const item of group) {
    const existing = buckets.get(item.hostKey)
    if (existing) {
      existing.push(item)
    } else {
      buckets.set(item.hostKey, [item])
    }
  }
  if (buckets.size <= 1) {
    return [...group]
  }
  const queues = [...buckets.values()]
  const interleaved: T[] = []
  let round = 0
  while (interleaved.length < group.length) {
    for (const queue of queues) {
      if (round < queue.length) {
        interleaved.push(queue[round])
      }
    }
    round += 1
  }
  return interleaved
}

/**
 * Ranks matched folders by semantic match quality, then prefers ordinary directories over dotfolders,
 * and round-robins tied hosts so an earlier host's duplicates never crowd later servers out of the preview.
 */
export function orderRankedFolders<T extends FolderRankingCandidate>(items: readonly T[]): T[] {
  if (items.length <= 1) {
    return [...items]
  }
  const annotated = items.map((item) => ({
    item,
    hidden: hasHiddenFolderSegment(item.path) ? 1 : 0
  }))
  annotated.sort((a, b) => {
    const rankDiff = comparePaletteDocumentRank(a.item.rank, b.item.rank)
    if (rankDiff !== 0) {
      return rankDiff
    }
    if (a.hidden !== b.hidden) {
      return a.hidden - b.hidden
    }
    if (a.item.order !== b.item.order) {
      return a.item.order - b.item.order
    }
    return a.item.identity < b.item.identity ? -1 : a.item.identity > b.item.identity ? 1 : 0
  })

  const ordered: T[] = []
  let start = 0
  while (start < annotated.length) {
    const head = annotated[start]
    let end = start + 1
    while (
      end < annotated.length &&
      annotated[end].hidden === head.hidden &&
      comparePaletteDocumentRank(head.item.rank, annotated[end].item.rank) === 0
    ) {
      end += 1
    }
    ordered.push(...interleaveByHost(annotated.slice(start, end).map((entry) => entry.item)))
    start = end
  }
  return ordered
}
