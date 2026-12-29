import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import * as prefNorm from './web-preference-normalization'
import { republishWebKeybindingsForSettings } from '../keybindings/web-keybindings-api'
import { SETTINGS_STORAGE_KEY, readJson, writeJson } from '../web-storage'

export function writeStoredSettings(
  settings: GlobalSettings,
  explicitActiveRuntimeEnvironmentId?: string | null
): void {
  const stored = readJson<Partial<GlobalSettings>>(SETTINGS_STORAGE_KEY, {})
  const durable = prefNorm.retainOriginalWebChatSetting(settings, stored)
  delete durable.nativeChatAutoContinueAfterUsageLimit
  delete durable.skillsPageAvailable
  if (explicitActiveRuntimeEnvironmentId !== undefined) {
    durable.activeRuntimeEnvironmentId = explicitActiveRuntimeEnvironmentId
  } else if (Object.hasOwn(stored, 'activeRuntimeEnvironmentId')) {
    durable.activeRuntimeEnvironmentId = stored.activeRuntimeEnvironmentId ?? null
  } else {
    delete durable.activeRuntimeEnvironmentId
  }
  writeJson(SETTINGS_STORAGE_KEY, durable)
  republishWebKeybindingsForSettings(durable)
}
