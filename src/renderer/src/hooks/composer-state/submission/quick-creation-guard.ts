import type { WorktreeCreationRequest } from '@/lib/workspace/creation/pending-worktree-creation'
import {
  buildQuickCreationRequest,
  type QuickCreationRequestInput,
  type QuickSubmitOptions
} from './quick-creation-request'

export type { QuickSubmitOptions }

/**
 * Curried request builder that carries the original submit's authority into background execution
 * and its saved Retry request.
 */
export function buildGuardedQuickCreationRequest(
  options?: Pick<QuickSubmitOptions, 'targetGuard'>
): (input: QuickCreationRequestInput) => WorktreeCreationRequest {
  const targetGuard = options?.targetGuard
  return (input) => buildQuickCreationRequest({ ...input, targetGuard })
}
