import React from 'react'
import type {
  GroupHeaderRow,
  WorktreeGroupBy
} from '../../../../../../shared/sidebar-list/row-types'
import {
  ProjectTodoHeaderActionButton,
  ProjectTodoHeaderBadge
} from '../../project-todos/ProjectTodoHeaderControls'

/** Project TODO badge or add button shown in a sidebar section header. */
export function SectionHeaderProjectTodoControl({
  slot,
  row,
  groupBy
}: {
  slot: 'badge' | 'action'
  row: GroupHeaderRow
  groupBy: WorktreeGroupBy
}): React.JSX.Element | null {
  return slot === 'badge' ? (
    <ProjectTodoHeaderBadge row={row} groupBy={groupBy} />
  ) : (
    <ProjectTodoHeaderActionButton row={row} groupBy={groupBy} />
  )
}
