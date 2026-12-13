import type { PaletteKind } from './palette-kind-tones'
import { FOLDER_SOURCE_ID } from './palette-folder-selection'
import { PROJECT_CREATE_SOURCE_ID } from './palette-project-create-source-id'
import { SESSION_SOURCE_ID } from './palette-session-source-id'

const EXTRA_HEADER_PREFIX = '__header_extra_'

/** The kind a section heading's dot takes, read from the heading id so no list builder changes. */
export function paletteSectionKind(headerId: string): PaletteKind | null {
  if (headerId.startsWith('__header_worktrees__')) {
    return 'worktree'
  }
  if (headerId.startsWith('__header_open_tabs__')) {
    return 'tab'
  }
  if (headerId === '__header_projects_groups__') {
    return 'project'
  }
  if (headerId.startsWith(EXTRA_HEADER_PREFIX)) {
    return paletteExtraSourceKind(headerId.slice(EXTRA_HEADER_PREFIX.length, -2))
  }
  return null
}

/** Source ids to the kind their rows carry; Bots and templates have none. */
export function paletteExtraSourceKind(sourceId: string): PaletteKind | null {
  return sourceId === FOLDER_SOURCE_ID
    ? 'folder'
    : sourceId === SESSION_SOURCE_ID
      ? 'session'
      : sourceId === PROJECT_CREATE_SOURCE_ID
        ? 'project-create'
        : null
}
