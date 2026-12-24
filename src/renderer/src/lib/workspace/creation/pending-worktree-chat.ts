import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import type { PendingWorktreeCreation, WorktreeCreationRequest } from './pending-worktree-creation'

/** Draft scope of the chat composer shown while this creation has no workspace yet. */
export function pendingCreationChatDraftScopeKey(creationId: string): string {
  return `pending-worktree-creation:${creationId}`
}

/** The first message this creation's chat will send: one sent while pending, else the composer's auto-submit prompt. */
export function pendingCreationHeldChatMessage(
  entry: Pick<PendingWorktreeCreation, 'heldChatMessage' | 'request'>
): string | null {
  if (entry.heldChatMessage !== undefined) {
    return entry.heldChatMessage
  }
  const { quickPrompt, promptDelivery } = entry.request
  return promptDelivery !== 'draft' && quickPrompt.trim() ? quickPrompt : null
}

/** The pending chat surface owns the first message and draft; hand both to the chat launch. */
export function withPendingChatInput(
  entry: PendingWorktreeCreation | undefined,
  request: WorktreeCreationRequest
): WorktreeCreationRequest {
  if (!entry || !pendingCreationOpensNativeChat({ phase: entry.phase, request })) {
    return request
  }
  const held = pendingCreationHeldChatMessage({ ...entry, request })
  // The draft prompt was seeded into the pending composer, whose draft the launch moves over.
  const { launchDraftPrompt: _seeded, ...rest } = request
  return { ...rest, quickPrompt: held ?? '', promptDelivery: 'auto-submit' }
}

/** Effective agent for a pending native chat creation, following any pre-launch harness pick. */
export function pendingCreationChatAgent(
  entry: Pick<PendingWorktreeCreation, 'chatLaunchPick' | 'request'> | undefined
): TuiAgent | null {
  return entry?.chatLaunchPick?.agent ?? entry?.request.agent ?? null
}

/** Effective chat session options for a pending native chat creation. */
export function pendingCreationChatOptions(
  entry: Pick<PendingWorktreeCreation, 'chatLaunchPick' | 'request'> | undefined
): Readonly<Record<string, string>> | undefined {
  return entry?.chatLaunchPick
    ? entry.chatLaunchPick.options
    : (entry?.request.launchInputs?.chatSessionOptions ??
        entry?.request.launchInputs?.sessionOptions)
}

export function canSwitchCreationToChat(entry: PendingWorktreeCreation): boolean {
  return (
    entry.status === 'creating' &&
    !entry.request.hookPreparation &&
    entry.request.canSwitchToChat === true &&
    entry.request.agentLaunchRoute === 'terminal-tui' &&
    entry.request.agent !== null
  )
}

/** True when this creation ends in a native chat, so its pending surface is the chat itself. */
export function pendingCreationOpensNativeChat(
  entry: Pick<PendingWorktreeCreation, 'phase' | 'request' | 'chatLaunchPick'>
): boolean {
  return (
    entry.request.agentLaunchRoute === 'structured-native-chat' &&
    pendingCreationChatAgent(entry) !== null &&
    entry.phase !== 'provisioning-vm' &&
    !entry.request.ephemeralVmRecipe
  )
}
