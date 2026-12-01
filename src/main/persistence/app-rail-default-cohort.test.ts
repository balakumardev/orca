import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeTestStores, createStore, testState, writeDataFile } from './persistence-test-harness'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: { isEncryptionAvailable: () => false }
}))

describe('app rail default cohort', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'orca-app-rail-default-'))
  })

  afterEach(async () => {
    await closeTestStores()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  const legacyProfile = (settings: Record<string, unknown>) => ({
    schemaVersion: 1,
    repos: [],
    worktreeMeta: {},
    settings,
    ui: {},
    githubCache: { pr: {}, issue: {} },
    workspaceSession: {}
  })

  it('defaults off for a new profile, persists across restart, and keeps an opt-in', async () => {
    const store = createStore()
    expect(store.getSettings().experimentalAppRail).toBe(false)
    await store.flushAsync()
    await closeTestStores()

    const reopened = createStore()
    expect(reopened.getSettings().experimentalAppRail).toBe(false)
    reopened.updateSettings({ experimentalAppRail: true })
    await reopened.flushAsync()
    await closeTestStores()

    const afterOptIn = createStore()
    expect(afterOptIn.getSettings().experimentalAppRail).toBe(true)
  })

  it('stays off for an existing profile without a choice, keeps explicit opt-in, and gives telemetry-only secondary profiles the fork default', async () => {
    writeDataFile(legacyProfile({ theme: 'dark' }))
    const existing = createStore()
    expect(existing.getSettings().experimentalAppRail).toBe(false)
    await existing.flushAsync()
    await closeTestStores()
    expect(createStore().getSettings().experimentalAppRail).toBe(false)
    await closeTestStores()

    writeDataFile(legacyProfile({ experimentalAppRail: true }))
    expect(createStore().getSettings().experimentalAppRail).toBe(true)
    await closeTestStores()

    writeDataFile({
      settings: {
        telemetry: {
          optedIn: true,
          existedBeforeTelemetryRelease: true,
          installId: 'install-1'
        }
      }
    })
    expect(createStore().getSettings().experimentalAppRail).toBe(false)
  })
})
