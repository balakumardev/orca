import { aiVaultTitleOfSession } from '../../ai-vault/contracts/ai-vault-session-title'
import type { ConversationNameTab } from './agent-row-conversation-name'
import { withNamedSessionTitleOnly } from './named-session-title-only'

// Why: Orca stamps its own labels into a tab's customTitle (the setup-script tab, orchestration workers), which
// cannot be told from a typed rename, so a row whose own session has a real name shows that name instead.
export function withNamedSessionOverTabName<
  T extends Pick<ConversationNameTab, 'customTitle' | 'aiVaultTitle'>
>(tab: T, agentType: string | null | undefined, providerSessionId: string | undefined): T {
  const named = withNamedSessionTitleOnly(tab)
  return named.customTitle &&
    aiVaultTitleOfSession(named.aiVaultTitle, agentType, providerSessionId)
    ? { ...named, customTitle: null }
    : named
}
