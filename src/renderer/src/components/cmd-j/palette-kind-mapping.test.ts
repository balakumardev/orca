import { describe, expect, it } from 'vitest'
import { getPaletteHostKind } from './palette-host-kind'
import { paletteSectionKind } from './palette-section-kind'

describe('palette kind mapping', () => {
  it('reads where a row lives from its host id', () => {
    expect(getPaletteHostKind('local', null)).toBe('local')
    expect(getPaletteHostKind('ssh:build-box', null)).toBe('ssh')
    expect(getPaletteHostKind('runtime:atlas', null)).toBe('remote')
    expect(getPaletteHostKind('runtime:ubuntu', 'Ubuntu-24.04')).toBe('wsl')
  })

  it('takes a heading dot from the ids the list builders write', () => {
    expect(paletteSectionKind('__header_worktrees__')).toBe('worktree')
    expect(paletteSectionKind('__header_open_tabs__2')).toBe('tab')
    expect(paletteSectionKind('__header_projects_groups__')).toBe('project')
    expect(paletteSectionKind('__header_extra_folders__')).toBe('folder')
    expect(paletteSectionKind('__header_extra_sessions__')).toBe('session')
    expect(paletteSectionKind('__header_extra_project-create__')).toBe('project-create')
    expect(paletteSectionKind('__header_actions_settings__')).toBeNull()
    expect(paletteSectionKind('__header_extra_bots__')).toBeNull()
  })
})
