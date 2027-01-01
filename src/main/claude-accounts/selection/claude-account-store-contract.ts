import type { Store } from '../../persistence/loading-store/store'
import type { ClaudeAccountStore as ClaudeAccountStoreBase } from './claude-account-selection-types'

export const CLAUDE_ACCOUNT_FOLDER_IN_USE_MESSAGE =
  "Orca couldn't delete this Claude account's folder. Quit any Claude running in this account, then remove it again."

export type ClaudeAccountStore = ClaudeAccountStoreBase & Pick<Store, 'updateSettingsAndFlush'>
