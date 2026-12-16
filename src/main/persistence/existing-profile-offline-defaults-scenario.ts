import { closeTestStores, createStore, dataFile, testState } from './persistence-test-harness'
import { profileStateDatabaseFile } from '../../shared/orca-profiles/profile-state-storage-paths'
import { updateAgentHookSettingsInProfileState } from './profile-state/offline-access/profile-state-offline-settings'

/** Reopens a profile after a saved App-rail opt-in, turns Activity off, then spreads offline defaults. */
export async function runSavedOptInAndOfflineDefaultsSpreadScenario() {
  const afterOptIn = createStore()
  const afterOptInSettings = afterOptIn.getSettings()
  afterOptIn.updateSettings({ experimentalActivityCenter: false })
  await afterOptIn.flushAsync()
  await closeTestStores()

  const afterActivityOff = createStore()
  const afterActivityOffSettings = afterActivityOff.getSettings()
  await closeTestStores()

  updateAgentHookSettingsInProfileState(
    {
      dataFile: dataFile(),
      databaseFile: profileStateDatabaseFile(testState.dir),
      profileId: 'persistence-test'
    },
    true
  )
  const afterOffline = createStore()
  const afterOfflineSettings = afterOffline.getSettings()
  return { afterOptInSettings, afterActivityOffSettings, afterOfflineSettings }
}
