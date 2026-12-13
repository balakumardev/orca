import type { Page } from '@stablyai/playwright-test'
import { expect } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import { getActiveWorktreeId } from './desktop/renderer-probes/store'
import {
  emitCodexHookStatus,
  openBlankTerminalTab,
  prepareActivityFollowSession,
  readHookEndpoint
} from './helpers/activity-follow-agents'
import { showActivityPane, threadRows } from './helpers/activity-sidebar'

test.use({ launchEnv: { ORCA_BACKGROUND_LAUNCH: '1' } })

type SessionKind = 'named' | 'fallback' | null

// A tab label and the title the agent's own session carries, as the store holds them for a live pane.
async function labelTab(
  page: Page,
  tabId: string,
  worktreeId: string,
  label: string,
  session: { id: string; title: string; kind: SessionKind }
): Promise<void> {
  await page.evaluate(
    ({ tabId, worktreeId, label, session }) => {
      window.__store?.setState((state) => ({
        tabsByWorktree: {
          ...state.tabsByWorktree,
          [worktreeId]: (state.tabsByWorktree[worktreeId] ?? []).map((tab) =>
            tab.id === tabId
              ? {
                  ...tab,
                  customTitle: label,
                  aiVaultTitle: session.kind
                    ? {
                        agent: 'codex' as const,
                        sessionId: session.id,
                        title: session.title,
                        kind: session.kind
                      }
                    : null
                }
              : tab
          )
        }
      }))
    },
    { tabId, worktreeId, label, session }
  )
}

test.describe('Activity row names', () => {
  test.beforeEach(async ({ orcaPage }) => {
    const hasPaneManager = await prepareActivityFollowSession(orcaPage)
    test.skip(
      !hasPaneManager,
      'Electron automation in this environment never mounts the live TerminalPane manager, so no agent can be started in a tab.'
    )
  })

  test("a row shows its own named session over the tab's label, and the label otherwise", async ({
    orcaPage,
    electronApp
  }) => {
    const endpoint = await readHookEndpoint(electronApp)
    const worktreeId = (await getActiveWorktreeId(orcaPage))!
    await showActivityPane(orcaPage)
    const now = Date.now()
    const cases = [
      {
        label: `STAMPED_LABEL_${now}`,
        session: { id: `named-${now}`, title: `SESSION_NAME_${now}`, kind: 'named' as const },
        shown: `SESSION_NAME_${now}`,
        hidden: `STAMPED_LABEL_${now}`
      },
      {
        label: `STAND_IN_LABEL_${now}`,
        session: { id: `fallback-${now}`, title: `FIRST_PROMPT_${now}`, kind: 'fallback' as const },
        shown: `STAND_IN_LABEL_${now}`,
        hidden: `FIRST_PROMPT_${now}`
      },
      {
        label: `NO_SESSION_LABEL_${now}`,
        session: { id: `none-${now}`, title: '', kind: null },
        shown: `NO_SESSION_LABEL_${now}`,
        hidden: null
      }
    ]

    for (const [index, item] of cases.entries()) {
      const { tabId, paneKey } = await openBlankTerminalTab(orcaPage)
      const prompt = `ROW_NAME_PROMPT_${index}_${now}`
      await emitCodexHookStatus(endpoint, {
        paneKey,
        worktreeId,
        state: 'working',
        prompt,
        sessionId: item.session.id
      })
      await expect(threadRows(orcaPage).filter({ hasText: prompt })).toBeVisible()
      await labelTab(orcaPage, tabId, worktreeId, item.label, item.session)
      await expect(threadRows(orcaPage).filter({ hasText: item.shown })).toBeVisible()
      if (item.hidden) {
        await expect(threadRows(orcaPage).filter({ hasText: item.hidden })).toHaveCount(0)
      }
    }
  })
})
