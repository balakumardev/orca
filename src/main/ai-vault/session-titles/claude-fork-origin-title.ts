import { dirname, join } from 'node:path'
import type { AiVaultSession } from '../../../shared/ai-vault/contracts/ai-vault-types'
import type { AiVaultSessionTitle } from '../../../shared/ai-vault/contracts/ai-vault-session-title'
import { wslGatedLstat } from '../../native-chat/transcript-filesystem/wsl-transcript-fs-access'
import { parseAgentSessionFileCached } from '../parse-cache/session-scanner-parse-cache'
import { generatedSessionTitle } from '../../../shared/ai-vault/contracts/ai-vault-session-title'

const MAX_FORK_HOPS = 8

export type ClaudeForkOriginTitle = Pick<AiVaultSessionTitle, 'title' | 'kind'>

// A fork's transcript sits beside its source's, so the source is found by id in the same folder.
async function parseSiblingClaudeSession(
  directory: string,
  sessionId: string,
  signal?: AbortSignal
): Promise<AiVaultSession | null> {
  const path = join(directory, `${sessionId}.jsonl`)
  try {
    const stats = await wslGatedLstat(path, 'scan', signal)
    if (!stats.isFile() || signal?.aborted) {
      return null
    }
    const session = await parseAgentSessionFileCached(
      {
        agent: 'claude',
        file: {
          path,
          mtimeMs: stats.mtimeMs,
          modifiedAt: stats.mtime.toISOString(),
          sizeBytes: stats.size
        },
        codexHome: null
      },
      process.platform,
      undefined,
      undefined,
      signal
    )
    return session?.agent === 'claude' && session.sessionId === sessionId ? session : null
  } catch {
    return null
  }
}

/**
 * Claude names a fork "<prompt> (Branch)" and carries that name through /clear, so a conversation
 * that descends from a fork would stop carrying the name it had. Its title is the one of the
 * ancestor that was never forked itself. Null keeps the session's own title: not a fork, or the
 * origin cannot be read to the end (moved, deleted, a cycle, too many hops).
 */
export async function claudeForkOriginTitle(
  session: AiVaultSession,
  transcriptPath: string,
  signal?: AbortSignal
): Promise<ClaudeForkOriginTitle | null> {
  if (session.agent !== 'claude' || !session.forkAncestorIds?.length) {
    return null
  }
  const directory = dirname(transcriptPath)
  const visited = new Set([session.sessionId])
  let current = session
  for (let hop = 0; hop < MAX_FORK_HOPS; hop++) {
    const ancestorId = current.forkAncestorIds?.find((id) => !visited.has(id))
    if (!ancestorId) {
      return originTitleOf(current)
    }
    visited.add(ancestorId)
    const ancestor = await parseSiblingClaudeSession(directory, ancestorId, signal)
    if (!ancestor) {
      return null
    }
    current = ancestor
  }
  return null
}

function originTitleOf(origin: AiVaultSession): ClaudeForkOriginTitle | null {
  const title = origin.title.trim()
  // The caller drops History's placeholder by the fork's id, so the origin's own is checked here.
  if (!title || title === generatedSessionTitle('claude', origin.sessionId)) {
    return null
  }
  return { title, ...(origin.titleKind ? { kind: origin.titleKind } : {}) }
}
