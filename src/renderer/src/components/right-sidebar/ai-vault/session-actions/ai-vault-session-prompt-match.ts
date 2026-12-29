import type { AiVaultSession } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'

export function agentMatches(session: AiVaultSession, agent: string | undefined): boolean {
  return agent === session.agent
}

export function providerSessionMatches(
  session: AiVaultSession,
  providerSessionId: string | undefined
) {
  return providerSessionId === session.sessionId
}

function normalizeMatchText(value: string | null | undefined): string {
  return value?.trim().replace(/\s+/g, ' ').toLowerCase() ?? ''
}

function longEnoughForPrefixMatch(value: string): boolean {
  return value.length >= 24
}

function textMatchesSessionPrompt(sessionText: string, candidateText: string): boolean {
  if (!sessionText || !candidateText) {
    return false
  }
  if (sessionText === candidateText) {
    return true
  }
  return (
    longEnoughForPrefixMatch(sessionText) &&
    longEnoughForPrefixMatch(candidateText) &&
    (sessionText.startsWith(candidateText) || candidateText.startsWith(sessionText))
  )
}

function sessionPromptCandidates(session: AiVaultSession): string[] {
  const candidates = new Set<string>()
  const title = normalizeMatchText(session.title)
  if (title) {
    candidates.add(title)
  }
  for (const message of session.previewMessages) {
    if (message.role !== 'user') {
      continue
    }
    const text = normalizeMatchText(message.text)
    if (text) {
      candidates.add(text)
    }
  }
  return [...candidates]
}

function entryPromptCandidates(entry: {
  prompt?: string
  promptCandidates?: readonly string[]
  stateHistory?: readonly { prompt: string }[]
}): string[] {
  const candidates = new Set<string>(entry.promptCandidates ?? [])
  const prompt = normalizeMatchText(entry.prompt)
  if (prompt) {
    candidates.add(prompt)
  }
  for (const historyEntry of entry.stateHistory ?? []) {
    const text = normalizeMatchText(historyEntry.prompt)
    if (text) {
      candidates.add(text)
    }
  }
  return [...candidates]
}

export function promptsMatchSession(
  session: AiVaultSession,
  entry: Parameters<typeof entryPromptCandidates>[0]
): boolean {
  const sessionCandidates = sessionPromptCandidates(session)
  if (sessionCandidates.length === 0) {
    return false
  }
  const entryCandidates = entryPromptCandidates(entry)
  return sessionCandidates.some((sessionText) =>
    entryCandidates.some((entryText) => textMatchesSessionPrompt(sessionText, entryText))
  )
}
