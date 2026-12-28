import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { hasRuntimeRpcErrorCode } from '../../../../../../shared/remote-runtime/rpc/runtime-rpc-error-code'
import type { CliConversationRowAgent } from '../../../../../../shared/agent-session/view/structured-agent-cli-conversation-adoption'
import { offlineWslResumeRefusalText } from '@/lib/agent-session/resume/history/offline-wsl-resume-refusal'
import {
  cliConversationExitGuidance,
  cliConversationNotSavedYet
} from '@/lib/agent-session/resume/history/cli-conversation-exit-guidance'
import * as workerGuard from '@/lib/agent-session/resume/history/cli-chat-resume-worker-guard'
import * as launchFailure from '@/lib/agent-session/launch/structured-agent-session-launch-failure'
import { agentSessionWriteFailureText } from '@/lib/agent-session/failure-text/agent-session-write-notice-text'

const toastTranslated = (...args: Parameters<typeof translate>) => toast.error(translate(...args))

/** Ownership conflicts and missing account-home conversations need actionable errors, not generic terminal preparation failures. */
export function notifyResumeInChatFailure(error: unknown, rowAgent: CliConversationRowAgent): void {
  const failure = launchFailure.structuredLaunchFailure(error)
  const identityRequired = failure?.code === 'agent_session_identity_required'
  const conflict = hasRuntimeRpcErrorCode(error, 'agent_session_conflict')
  if (conflict || failure?.code === 'agent_session_conflict') {
    if (failure?.details?.reason === 'conversationHeldElsewhere' && !failure.owner) {
      toast.error(cliConversationExitGuidance(rowAgent))
    } else {
      toastTranslated(
        'auto.components.right.sidebar.AiVaultPanel.resumeInChatConflict',
        'Another chat is already holding this conversation.'
      )
    }
    return
  }
  if (workerGuard.isWorkerTaskOpenRefusal(failure)) {
    toast.error(workerGuard.workerTaskOpenToastMessage())
    return
  }
  if (identityRequired && failure.details?.reason === 'transcriptNotFound') {
    toast.error(cliConversationNotSavedYet(rowAgent))
    return
  }
  // The host refuses this before any chat opens, so the toast says where it was saved.
  if (identityRequired && failure.details?.otherFolder) {
    toast.error(agentSessionWriteFailureText(failure, 'read-history'))
    return
  }
  const missingIdentity = hasRuntimeRpcErrorCode(error, 'agent_session_identity_required')
  if (identityRequired || missingIdentity) {
    toastTranslated(
      'auto.components.right.sidebar.AiVaultPanel.resumeInChatTranscriptMissing',
      "This conversation's history could not be loaded, so it cannot be resumed in chat."
    )
    return
  }
  const offlineRefusal = offlineWslResumeRefusalText(failure)
  if (offlineRefusal) {
    toast.error(offlineRefusal)
    return
  }
  toastTranslated(
    'auto.components.right.sidebar.AiVaultPanel.resumeInChatFailed',
    'Could not resume this session in a new chat.'
  )
}
