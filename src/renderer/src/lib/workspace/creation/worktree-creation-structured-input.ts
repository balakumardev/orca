import { useAppStore } from '@/store/index'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { projectPendingStructuredWorktreeRequest } from '@/lib/workspace/creation/pending-worktree-structured-request'
import { capturePendingCreationQueuedChatMessages } from '@/lib/workspace/creation/worktree-creation-queued-chat-messages'
import { resolveStructuredSessionHandoffSource } from '@/lib/workspace/creation/worktree-creation-cross-window-input-sync'
import {
  captureNativeChatStagedInput,
  hasNativeChatStagedFiles,
  holdNativeChatStagedInput
} from '@/store/native-chat/drafts/native-chat-draft-attachment-staging'
import { nativeChatComposerHasUserContent } from '@/store/native-chat/attachments/native-chat-pending-attachment-cache'
import type { WorktreeCreationRequest } from '@/lib/workspace/creation/pending-worktree-creation'
import type { WorktreeCreationCrossWindowHandoff } from '@/lib/workspace/creation/worktree-creation-cross-window-input-sync'
import { batchPendingChatMessages } from '@/lib/workspace/creation/worktree-creation-queued-chat-messages'
import { botMentionsAt } from '#shared/bots/turns/bot-mention-context'

export function prepareStructuredWorktreeInput(args: {
  creationId: string
  request: WorktreeCreationRequest
  worktreeId: string
  handoff: WorktreeCreationCrossWindowHandoff | undefined
}) {
  const frozen = args.handoff
    ? undefined
    : useAppStore.getState().pendingWorktreeCreations[args.creationId]
  const pending = batchPendingChatMessages(frozen)
  const request = args.handoff
    ? args.request
    : projectPendingStructuredWorktreeRequest(pending, args.request)
  const { agent } = request
  if (!agent) {
    return null
  }
  const promptSkills = args.handoff?.heldChatSkills ?? pending?.heldChatSkills
  const { sourceScope, queuedSource } = resolveStructuredSessionHandoffSource(
    args.creationId,
    agent,
    args.handoff,
    pending
  )
  const queued = capturePendingCreationQueuedChatMessages(sourceScope, queuedSource)
  const promptAttachments = queued.heldAttachments
  const promptInput = {
    text: request.launchDraftPrompt ?? request.quickPrompt,
    attachments: promptAttachments
  }
  if (pending !== frozen) {
    // Replace the individual file holds so settling the batch releases them all.
    holdNativeChatStagedInput(sourceScope, promptInput)
  }
  const prepareInput = captureNativeChatStagedInput(sourceScope, promptInput)
  const pairedServerId = runtimeEnvironmentIdOrLocalUnlessTwin(
    useAppStore.getState(),
    args.worktreeId
  )
  // A paired server's text keeps its quotes until upload, so a returned message still names its files.
  const agentText = (text: string): string =>
    pairedServerId ? text : prepareInput.localInput({ text }).text
  const launchInput = { ...promptInput, text: agentText(promptInput.text) }
  const needsChat = (): boolean =>
    Boolean(
      botMentionsAt(launchInput.text).length > 0 ||
      args.handoff?.hasPendingChatInput ||
      promptAttachments?.length ||
      promptSkills?.length ||
      frozen?.queuedChatMessages?.length ||
      (!args.handoff && nativeChatComposerHasUserContent(sourceScope)) ||
      hasNativeChatStagedFiles(sourceScope)
    )

  return {
    pending,
    request,
    agent,
    promptSkills,
    sourceScope,
    queued,
    promptAttachments,
    promptInput,
    prepareInput,
    pairedServerId,
    agentText,
    needsChat,
    launchInput
  }
}
