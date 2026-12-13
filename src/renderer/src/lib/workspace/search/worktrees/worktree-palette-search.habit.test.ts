import { describe, expect, it } from 'vitest'
import {
  makeRepo,
  makeWorktree
} from '@/components/worktree-jump/worktree-jump-palette-test-fixtures'
import { comparePaletteRankedItems } from '@/lib/workspace/search/palette/cmd-j-section-leadership'
import { createPaletteSearchContext } from '../../../../../../shared/palette-match/palette-ranking'
import type { Worktree } from '../../../../../../shared/worktree/types'
import { buildWorktreePaletteDocuments } from './worktree-palette-document'
import { searchWorktreeDocuments } from './worktree-palette-search'

const HOUR_MS = 60 * 60 * 1000
const NOW = 1_800_000_000_000
const repo = makeRepo()
const repoMap = new Map([[repo.id, repo]])

// Mirrors the palette hook: results are ordered by `comparePaletteRankedItems` over the list index.
function rankedNames(
  worktrees: Worktree[],
  query: string,
  habitCreditMsByWorktree?: (worktree: Worktree) => number
): string[] {
  const results = searchWorktreeDocuments({
    worktrees,
    query,
    documents: buildWorktreePaletteDocuments(worktrees, { repoMap }),
    repoMap,
    context: createPaletteSearchContext(NOW),
    habitCreditMsByWorktree
  })
  return results
    .map((result, index) => ({ result, index }))
    .sort((a, b) =>
      comparePaletteRankedItems(
        {
          rank: a.result.rank,
          order: a.index,
          identity: a.result.worktreeId,
          activity: a.result.activity
        },
        {
          rank: b.result.rank,
          order: b.index,
          identity: b.result.worktreeId,
          activity: b.result.activity
        }
      )
    )
    .map(
      ({ result }) => worktrees.find((worktree) => worktree.id === result.worktreeId)!.displayName
    )
}

describe('worktree search with a habit credit', () => {
  const api = makeWorktree('api', 'alpha-api', { lastActivityAt: NOW - 3 * HOUR_MS })
  const web = makeWorktree('web', 'alpha-web', { lastActivityAt: NOW - 2 * HOUR_MS })
  const credit24h = (worktree: Worktree): number => (worktree.id === 'api' ? 24 * HOUR_MS : 0)

  it('keeps the recency order when there is no credit', () => {
    expect(rankedNames([api, web], 'alpha')).toEqual(['alpha-web', 'alpha-api'])
    expect(rankedNames([api, web], 'alpha', () => 0)).toEqual(['alpha-web', 'alpha-api'])
  })

  it('puts the credited workspace first between equally good matches', () => {
    // api (3 h ago) is credited up to the halfway point, 1.5 h ago, ahead of web (2 h ago).
    expect(rankedNames([api, web], 'alpha', credit24h)).toEqual(['alpha-api', 'alpha-web'])
  })

  it('never lets a credit jump over a workspace used after the halfway point', () => {
    const fresh = makeWorktree('fresh', 'alpha-new', { lastActivityAt: NOW - 10 * 60 * 1000 })
    expect(rankedNames([api, web, fresh], 'alpha', credit24h)).toEqual([
      'alpha-new',
      'alpha-api',
      'alpha-web'
    ])
  })

  it('never lets a credit beat a strictly better match', () => {
    const better = makeWorktree('better', 'alpha-api', { lastActivityAt: NOW - 100 * HOUR_MS })
    const weaker = makeWorktree('weaker', 'xalpha', { lastActivityAt: NOW - 60 * 1000 })
    const credit = (worktree: Worktree): number => (worktree.id === 'weaker' ? 24 * HOUR_MS : 0)
    expect(rankedNames([weaker, better], 'alp', credit)).toEqual(['alpha-api', 'xalpha'])
  })
})
