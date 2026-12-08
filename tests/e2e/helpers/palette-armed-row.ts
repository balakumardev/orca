import type { Locator } from '@playwright/test'
import { expect } from '@stablyai/playwright-test'

// A typed search arms the head of its list when the query commits, and that is also when its Create row appears. Rows
// that join afterwards (an open tab named like the project, a few hundred ms after its workspace opens) are put
// above without moving a highlight the keys placed. So wait for the commit, then reach the row with the keys: a row
// that is only armed by default may lose the highlight to a row that becomes the head.
export async function arrowToRow(palette: Locator, input: Locator, row: Locator): Promise<void> {
  if ((await input.inputValue()).trim() !== '') {
    await expect(palette.locator('[cmdk-item][data-value="__create_worktree__"]')).toBeVisible()
  }
  await expect(row).toBeVisible()
  // Down and up again makes the highlight a key-moved one even when `row` is the head it already sits on.
  await input.press('ArrowDown')
  await input.press('ArrowUp')
  for (let attempt = 0; attempt < 16; attempt++) {
    if ((await row.getAttribute('aria-selected')) === 'true') {
      return
    }
    await input.press('ArrowDown')
  }
  await expect(row).toHaveAttribute('aria-selected', 'true')
}
