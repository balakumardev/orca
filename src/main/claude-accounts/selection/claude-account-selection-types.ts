import type {
  ClaudeManagedAccountSummary,
  ClaudeRateLimitAccountsState
} from '../../../shared/agent-accounts/managed-account-types'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { RateLimitService } from '../../rate-limits/service/rate-limit-service'
import type { Store } from '../../persistence/loading-store/store'
import type { SelectionRouter } from './claude-listing-logins'
import type { ClaudeRuntimeAuthService } from '../runtime-auth-service'
import type { AddedReplyField } from '#shared/rpc-contract/added-reply-field'

export type StateAdds<Field extends keyof ClaudeRateLimitAccountsState> = AddedReplyField<
  ClaudeRateLimitAccountsState,
  Field
>
export type SummaryAdds<Field extends keyof ClaudeManagedAccountSummary> = AddedReplyField<
  ClaudeManagedAccountSummary,
  Field
>

export type ClaudeAccountSettings = Pick<
  GlobalSettings,
  | 'claudeManagedAccounts'
  | 'activeClaudeManagedAccountId'
  | 'activeClaudeManagedAccountIdsByRuntime'
  | 'managedAccountDisplayNames'
  | 'automaticAccountSwitchFloors'
>

export type ClaudeAccountStoreBase = {
  getSettings: () => ClaudeAccountSettings
  updateSettings: (
    patch: Partial<ClaudeAccountSettings>,
    options?: { notifyListeners?: boolean }
  ) => unknown
}

export type ClaudeAccountStore = Pick<Store, 'updateSettingsAndFlush'> & ClaudeAccountStoreBase

export type ClaudeAccountRuntime = Pick<
  ClaudeRuntimeAuthService,
  'syncForCurrentSelection' | 'publishAll' | 'removeAccountFolder' | 'prepareAccountFolder'
> & {
  router: SelectionRouter
}

export type ClaudeAccountUsage = Pick<
  RateLimitService,
  'evictInactiveClaudeCache' | 'refreshForClaudeAccountChange'
> &
  Partial<Pick<RateLimitService, 'deleteAccountReadings'>>

export const CLAUDE_ACCOUNT_FOLDER_IN_USE_MESSAGE =
  "Orca couldn't delete this Claude account's folder. Quit any Claude running in this account, then remove it again."
