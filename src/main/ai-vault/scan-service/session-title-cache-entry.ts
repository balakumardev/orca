import type { AiVaultSession } from '../../../shared/ai-vault/contracts/ai-vault-types'
import type { AiVaultSessionTitle } from '../../../shared/ai-vault/contracts/ai-vault-session-title'
import type { CachedAiVaultSessionTitle } from '../session-titles/session-title-file-reader'

/** The title-index record for one scanned session, keeping the transcript path only where it is still needed. */
export function sessionTitleCacheEntry(session: AiVaultSession): CachedAiVaultSessionTitle {
  return {
    agent: session.agent as AiVaultSessionTitle['agent'],
    sessionId: session.sessionId,
    title: session.title.trim(),
    ...(session.titleKind ? { kind: session.titleKind } : {}),
    ...(!session.titleKind || session.forkAncestorIds?.length
      ? { transcriptPath: session.filePath }
      : {})
  }
}
