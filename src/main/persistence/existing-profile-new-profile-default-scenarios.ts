import { it, expect } from 'vitest'
import {
  closeTestStores,
  createSqliteTestStore,
  createStore,
  readPersistedState,
  testState,
  writeDataFile
} from './persistence-test-harness'
import { Store } from './loading-store/store'
import { initializeNewOrcaProfileState } from '../orca-profiles/storage/new-profile-state'
import { getOrcaProfileDataFile } from '../orca-profiles/profile-storage-paths'
import { runSavedOptInAndOfflineDefaultsSpreadScenario } from './existing-profile-offline-defaults-scenario'

export const legacyProfile = (settings: Record<string, unknown>) => ({
  schemaVersion: 1,
  repos: [],
  worktreeMeta: {},
  settings,
  ui: {},
  githubCache: { pr: {}, issue: {} },
  workspaceSession: {}
})

/** Registers the new-profile default scenarios inside the caller's existing-profile describe block. */
export function registerNewProfileDefaultScenarios(): void {
  it('keeps a status bar selection saved on a fresh profile when the profile is reopened', async () => {
    const store = createStore()
    store.updateUI({ statusBarItems: ['claude', 'ssh'] })
    await store.flushAsync()
    await closeTestStores()
    expect(createStore().getUI().statusBarItems).toEqual(['claude', 'ssh'])
  })

  it('starts App rail off and Activity Center on for a new profile, across restart, and keeps a saved opt-in and an offline defaults spread', async () => {
    const store = createStore()
    const newProfileDefaults = {
      experimentalAppRail: false,
      experimentalActivityCenter: true,
      showPluginsButton: true,
      skillsPageAvailable: false,
      showMobileButton: false
    }
    expect(store.getSettings()).toMatchObject(newProfileDefaults)
    await store.flushAsync()
    await closeTestStores()

    const reopened = createStore()
    expect(reopened.getSettings()).toMatchObject(newProfileDefaults)
    reopened.updateSettings({
      experimentalAppRail: true,
      showMobileButton: true,
      showPluginsButton: false
    })
    await reopened.flushAsync()
    await closeTestStores()

    const { afterOptInSettings, afterActivityOffSettings, afterOfflineSettings } =
      await runSavedOptInAndOfflineDefaultsSpreadScenario()
    expect(afterOptInSettings).toMatchObject({
      experimentalAppRail: true,
      experimentalActivityCenter: true,
      showPluginsButton: false,
      showMobileButton: true
    })
    expect(afterActivityOffSettings).toMatchObject({
      experimentalAppRail: true,
      experimentalActivityCenter: false,
      showPluginsButton: false,
      showMobileButton: true
    })
    expect(afterOfflineSettings.experimentalAppRail).toBe(true)
    expect(afterOfflineSettings.showMobileButton).toBe(true)
  })

  it('starts App rail off and Activity Center on for a profile created before its first load, through that load', async () => {
    await initializeNewOrcaProfileState('persistence-test', undefined, testState.dir)
    const createdFile = getOrcaProfileDataFile('persistence-test', testState.dir)
    expect(readPersistedState(createdFile).settings).toMatchObject({
      experimentalAppRail: false,
      experimentalActivityCenter: true
    })
    for (let run = 0; run < 2; run++) {
      const store = createSqliteTestStore(Store, { dataFile: createdFile })
      expect(store.getSettings()).toMatchObject({
        experimentalAppRail: false,
        experimentalActivityCenter: true
      })
      await store.flushAsync()
      await closeTestStores()
    }
  })

  it('keeps first-session Recent sort, Option as Alt and card choices of a new profile across restart', async () => {
    const store = createStore()
    store.updateUI({ sortBy: 'recent', worktreeCardProperties: ['status', 'unread'] })
    store.updateSettings({ terminalMacOptionAsAlt: 'true' })
    await store.flushAsync()
    await closeTestStores()

    const reopened = createStore()
    expect(reopened.getUI().sortBy).toBe('recent')
    expect(reopened.getUI().worktreeCardProperties).toEqual(['status', 'unread'])
    expect(reopened.getSettings().terminalMacOptionAsAlt).toBe('true')
  })

  it('keeps Activity Center coupled to App rail on settings updates', () => {
    const store = createStore()
    store.updateSettings({ experimentalAppRail: false })
    expect(store.getSettings().experimentalActivityCenter).toBe(false)
    store.updateSettings({ experimentalActivityCenter: true })
    expect(store.getSettings().experimentalActivityCenter).toBe(false)

    store.updateSettings({ experimentalAppRail: true, experimentalActivityCenter: true })
    expect(store.getSettings().experimentalAppRail).toBe(true)
    expect(store.getSettings().experimentalActivityCenter).toBe(true)

    store.updateSettings({ experimentalAppRail: false })
    expect(store.getSettings().experimentalAppRail).toBe(false)
    expect(store.getSettings().experimentalActivityCenter).toBe(false)
  })

  it('keeps App rail and Activity Center off for an existing profile without a choice, keeps saved choices, and starts telemetry-only secondary profiles with the fork App rail off and Activity Center on', async () => {
    const railAndActivity = (store: Store) => {
      const { experimentalAppRail, experimentalActivityCenter } = store.getSettings()
      return [experimentalAppRail, experimentalActivityCenter]
    }
    writeDataFile(legacyProfile({ theme: 'dark' }))
    const existing = createStore()
    expect(railAndActivity(existing)).toEqual([false, false])
    await existing.flushAsync()
    await closeTestStores()
    expect(readPersistedState().settings).toMatchObject({
      experimentalAppRail: false,
      experimentalActivityCenter: false
    })
    expect(railAndActivity(createStore())).toEqual([false, false])
    await closeTestStores()

    writeDataFile(legacyProfile({ experimentalAppRail: false }))
    expect(railAndActivity(createStore())).toEqual([false, false])
    await closeTestStores()

    // Rail opted in before Activity Center existed: Activity Center stays off.
    writeDataFile(legacyProfile({ experimentalAppRail: true }))
    expect(railAndActivity(createStore())).toEqual([true, false])
    await closeTestStores()

    writeDataFile(legacyProfile({ experimentalAppRail: true, experimentalActivityCenter: true }))
    expect(railAndActivity(createStore())).toEqual([true, true])
    await closeTestStores()

    writeDataFile(legacyProfile({ experimentalAppRail: false, experimentalActivityCenter: false }))
    expect(railAndActivity(createStore())).toEqual([false, false])
    await closeTestStores()

    writeDataFile({
      settings: {
        telemetry: { optedIn: true, existedBeforeTelemetryRelease: true, installId: 'install-1' }
      }
    })
    const secondary = createStore()
    expect(railAndActivity(secondary)).toEqual([false, true])
    expect(secondary.getSettings().skillsPageAvailable).toBe(false)
    expect(secondary.getSettings().showPluginsButton).toBe(true)
  })

  it('keeps legacy Skills, Mobile and Plugins visibility unless the profile saved a choice', async () => {
    writeDataFile(legacyProfile({ theme: 'dark' }))
    const existing = createStore()
    expect(existing.getSettings().skillsPageAvailable).toBe(true)
    expect(existing.getSettings().showMobileButton).toBe(true)
    expect(existing.getSettings().showPluginsButton).toBe(false)
    await existing.flushAsync()
    await closeTestStores()
    expect(readPersistedState().settings.showMobileButton).toBe(true)
    expect(createStore().getSettings().showMobileButton).toBe(true)
    await closeTestStores()

    writeDataFile(legacyProfile({ showMobileButton: false, showPluginsButton: true }))
    const customized = createStore().getSettings()
    expect(customized.showMobileButton).toBe(false)
    expect(customized.showPluginsButton).toBe(true)
    await closeTestStores()

    writeDataFile(legacyProfile({ showMobileButton: true }))
    expect(createStore().getSettings().showMobileButton).toBe(true)
    await closeTestStores()

    writeDataFile({
      settings: {
        telemetry: { optedIn: true, existedBeforeTelemetryRelease: true, installId: 'install-1' }
      }
    })
    expect(createStore().getSettings().showMobileButton).toBe(false)
  })

  it('marks the Agent Dashboard as enabled before only for profiles that turned it on', async () => {
    const everEnabled = (settings: Record<string, unknown>) => {
      writeDataFile(legacyProfile(settings))
      return createStore().getSettings().experimentalAgentDashboardEverEnabled
    }
    expect(everEnabled({ theme: 'dark' })).toBe(false)
    await closeTestStores()
    // v1.4.156-v1.4.175 saved 'in-window' into every profile as the default.
    expect(everEnabled({ experimentalAgentDashboardMode: 'in-window' })).toBe(false)
    await closeTestStores()
    expect(
      everEnabled({
        experimentalAgentDashboardPopout: false,
        experimentalAgentDashboardMode: 'popout'
      })
    ).toBe(true)
    await closeTestStores()

    writeDataFile(legacyProfile({ experimentalAgentDashboardPopout: true }))
    const enabled = createStore()
    expect(enabled.getSettings().experimentalAgentDashboardEverEnabled).toBe(true)
    enabled.updateSettings({ experimentalAgentDashboardPopout: false })
    expect(enabled.getSettings().experimentalAgentDashboardEverEnabled).toBe(true)
    await enabled.flushAsync()
    await closeTestStores()
    expect(createStore().getSettings()).toMatchObject({
      experimentalAgentDashboardPopout: false,
      experimentalAgentDashboardEverEnabled: true
    })
  })

  it('deletes Orca chats with their workspace only for new profiles or an earlier opt-in', async () => {
    expect(createStore().getSettings().deleteOrcaChatsWithWorkspace).toBe(true)
    await closeTestStores()

    await initializeNewOrcaProfileState('created', undefined, testState.dir)
    expect(
      readPersistedState(getOrcaProfileDataFile('created', testState.dir), 'created').settings
        .deleteOrcaChatsWithWorkspace
    ).toBe(true)

    writeDataFile(legacyProfile({ theme: 'dark' }))
    const existing = createStore()
    expect(existing.getSettings().deleteOrcaChatsWithWorkspace).toBe(false)
    await existing.flushAsync()
    await closeTestStores()
    expect(createStore().getSettings().deleteOrcaChatsWithWorkspace).toBe(false)
    await closeTestStores()

    writeDataFile(legacyProfile({ deleteChatHistoryWithWorkspace: true }))
    const optedIn = createStore().getSettings()
    expect(optedIn.deleteOrcaChatsWithWorkspace).toBe(true)
    expect(optedIn.deleteAgentTranscriptsWithWorkspace).toBe(true)
  })
}
