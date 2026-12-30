import { describe, expect, it, vi } from 'vitest'
import type { FolderSearchEntry } from '../../../../shared/folder-search-types'
import { buildFolderPaletteResults, folderParentPath } from './palette-folder-results'

const actions = { onOpen: vi.fn(), decorate: () => ({}) }

function entries(...paths: string[]): FolderSearchEntry[] {
  return paths.map((path) => ({ path, kind: 'folder' }))
}

describe('folderParentPath', () => {
  it('drops the last segment for either separator', () => {
    expect(folderParentPath('/home/dev/code/app')).toBe('/home/dev/code')
    expect(folderParentPath('C:\\dev\\code\\app')).toBe('C:\\dev\\code')
  })
})

describe('buildFolderPaletteResults', () => {
  it('matches on the folder name and ranks a name match above a path-only match', () => {
    const results = buildFolderPaletteResults(
      entries('/home/dev/orca-notes/zzz', '/home/dev/code/orca', '/home/dev/code/unrelated'),
      'orca',
      actions
    )
    expect(results.map((result) => result.id)).toEqual([
      '/home/dev/code/orca',
      '/home/dev/orca-notes/zzz'
    ])
    expect(results[0].title).toBe('orca')
    expect(results[0].titleRanges).toEqual([{ start: 0, end: 4 }])
  })

  it('previews only the best matches up to the limit it is given', () => {
    const many = entries(...Array.from({ length: 20 }, (_, index) => `/code/app-${index}`))
    expect(buildFolderPaletteResults(many, 'app', actions, 3)).toHaveLength(3)
  })

  it('stays out of the palette-wide section ranking, ordering rows by their place after sorting', () => {
    const results = buildFolderPaletteResults(
      entries('/home/dev/orca-notes/zzz', '/home/dev/code/orca'),
      'orca',
      actions
    )
    // A rank or quality would let a folder lead the list or arm Enter ahead of workspaces and actions.
    expect(results.map((result) => [result.rank, result.qualityClass, result.order])).toEqual([
      [null, null, 0],
      [null, null, 1]
    ])
  })

  it('keeps scan order among equal matches, so nearer folders come first', () => {
    const results = buildFolderPaletteResults(
      entries('/code/app-b', '/code/group/app-a'),
      'app',
      actions
    )
    expect(results.map((result) => result.id)).toEqual(['/code/app-b', '/code/group/app-a'])
  })

  it('returns nothing when no folder matches', () => {
    expect(buildFolderPaletteResults(entries('/code/app'), 'zzzz', actions)).toEqual([])
  })

  it('opens the entry the row stands for', () => {
    const onOpen = vi.fn()
    const [result] = buildFolderPaletteResults(entries('/code/app'), 'app', {
      ...actions,
      onOpen
    })
    result.onSelect()
    expect(onOpen).toHaveBeenCalledWith({ path: '/code/app', kind: 'folder' })
  })

  it('matches folders by host label when provided and ignores host queries when omitted', () => {
    const remoteEntries: FolderSearchEntry[] = [
      { path: '/Users/dev/workspace/factors', kind: 'git-root', executionHostId: 'local' },
      {
        path: '/home/dev/workspace/factors',
        kind: 'git-root',
        executionHostId: 'runtime:tachyon'
      }
    ]
    const hostLabels = new Map([
      ['local', 'This computer'],
      ['runtime:tachyon', 'tachyon']
    ])
    const matched = buildFolderPaletteResults(remoteEntries, 'tachyon factors', {
      ...actions,
      hostLabel: (entry) => hostLabels.get(entry.executionHostId ?? 'local')
    })
    expect(matched).toHaveLength(1)
    expect(matched[0].id).toContain('runtime:tachyon')
    expect(matched[0].title).toBe('factors')

    expect(buildFolderPaletteResults(remoteEntries, 'tachyon factors', actions)).toEqual([])
  })

  it('ranks ordinary directories ahead of dotfolder paths on equal matches', () => {
    const mixed = entries(
      '/home/dev/.claude/memory/factors',
      '/home/dev/.cyrus/repos/factors',
      '/home/dev/workspace/factors'
    )
    const results = buildFolderPaletteResults(mixed, 'factors', actions)
    expect(results.map((result) => result.id)).toEqual([
      '/home/dev/workspace/factors',
      '/home/dev/.claude/memory/factors',
      '/home/dev/.cyrus/repos/factors'
    ])
  })

  it('interleaves tied hosts round-robin so earlier hosts cannot starve later servers', () => {
    const multiHost: FolderSearchEntry[] = [
      { path: '/Users/dev/a/factors', kind: 'folder', executionHostId: 'local' },
      { path: '/Users/dev/b/factors', kind: 'folder', executionHostId: 'local' },
      { path: '/home/bot/a/factors', kind: 'folder', executionHostId: 'runtime:botbox' },
      { path: '/home/bot/b/factors', kind: 'folder', executionHostId: 'runtime:botbox' },
      { path: '/home/bot/c/factors', kind: 'folder', executionHostId: 'runtime:botbox' },
      { path: '/home/bot/d/factors', kind: 'folder', executionHostId: 'runtime:botbox' },
      { path: '/home/tac/workspace/factors', kind: 'git-root', executionHostId: 'runtime:tachyon' }
    ]
    const results = buildFolderPaletteResults(multiHost, 'factors', actions, 6)
    expect(results.slice(0, 3).map((result) => result.id)).toEqual([
      '/Users/dev/a/factors',
      expect.stringContaining('runtime:botbox'),
      expect.stringContaining('runtime:tachyon')
    ])
  })
})
