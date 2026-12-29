import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import * as prefNorm from './web-preference-normalization'

/** Whether reading stored settings changed one of the persisted migration fields, so the migrated copy must be saved back. */
export function storedSettingsNeedMigrationWrite(
  stored: Partial<GlobalSettings>,
  migratedStored: Partial<GlobalSettings>
): boolean {
  return (
    stored.autoRenameBranchFromWork !== migratedStored.autoRenameBranchFromWork ||
    stored.autoRenameBranchFromWorkDefaultedOn !==
      migratedStored.autoRenameBranchFromWorkDefaultedOn ||
    stored.terminalCursorStyle !== migratedStored.terminalCursorStyle ||
    stored.terminalCursorStyleDefaultedToBlock !==
      migratedStored.terminalCursorStyleDefaultedToBlock ||
    // Keep this explicit migration check even though terminalCustomThemes identity currently forces the branch.
    stored.terminalAllowOsc52Clipboard !== migratedStored.terminalAllowOsc52Clipboard ||
    stored.terminalAllowOsc52ClipboardDefaultedOnForAllUsers !==
      migratedStored.terminalAllowOsc52ClipboardDefaultedOnForAllUsers ||
    stored.terminalCustomThemes !== migratedStored.terminalCustomThemes ||
    stored.terminalColorOverridesSplit !== migratedStored.terminalColorOverridesSplit ||
    stored.uiLanguage !== migratedStored.uiLanguage ||
    stored.pluginAppThemeLight !== migratedStored.pluginAppThemeLight ||
    stored.pluginAppThemeDark !== migratedStored.pluginAppThemeDark ||
    stored.experimentalAppRail !== migratedStored.experimentalAppRail ||
    stored.experimentalActivityCenter !== migratedStored.experimentalActivityCenter ||
    stored.showMobileButton !== migratedStored.showMobileButton ||
    stored.experimentalWorktreeCardV2 !== migratedStored.experimentalWorktreeCardV2 ||
    stored.worktreeCardStyleInSettings !== migratedStored.worktreeCardStyleInSettings ||
    stored.terminalEqualizeSplitsNoticePending !==
      migratedStored.terminalEqualizeSplitsNoticePending ||
    stored.nativeChatComposerDetails !== migratedStored.nativeChatComposerDetails ||
    stored.nativeChatMarkNewMessages !== migratedStored.nativeChatMarkNewMessages ||
    prefNorm.needsChatUiChoiceCarry(stored) ||
    stored.uiLanguagePortugueseMigrationApplied !== true
  )
}
