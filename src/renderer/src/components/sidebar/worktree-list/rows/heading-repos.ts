import type { Repo } from '#shared/repository/repo-types'
import type { RenderRow } from '../listing/render-row'

const headingReposByRows = new WeakMap<readonly RenderRow[], (Repo | undefined)[]>()

/** For each row, the project copy its heading stands for. */
export function headingRepos(rows: readonly RenderRow[]): (Repo | undefined)[] {
  let repos = headingReposByRows.get(rows)
  if (!repos) {
    let heading: Repo | undefined
    repos = rows.map((row) => {
      if (row.type === 'header') {
        heading = row.repo
      }
      return heading
    })
    headingReposByRows.set(rows, repos)
  }
  return repos
}
