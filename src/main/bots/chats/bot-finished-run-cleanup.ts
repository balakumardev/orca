// Closes finished bot automation runs immediately after idle release, and retires stale bot-run
// and released-worker tabs at host start so finished work stops cluttering Activity.
import {
  isOrcaSessionId,
  type OrcaSessionId
} from '#shared/agent-session/identity/orca-session-address'
import type { Bot } from '#shared/bot-types'
import { folderWorkspaceKey } from '#shared/workspace/identity/workspace-scope'
import type { BotRunReconcile } from '../../automations/bot-automation-launch'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { hasQueuedRecoverableSubmission } from './bot-finished-chat-eligibility'
import {
  hasEmptyJournalQueue,
  hasNoOpenBotItems,
  isClosableBotHomeChat,
  isNotClearedRecord,
  isReleasedSettledRecord,
  isSessionBusyOrObserved,
  isStaleBotTabAgeEligible,
  isStaleOrphanWorkerTab,
  ORPHAN_WORKER_TAB_GRACE_MS,
  sessionIdentityIds,
  STALE_BOT_TAB_EVICTED_GRACE_MS
} from './bot-finished-run-cleanup-eligibility'

export { ORPHAN_WORKER_TAB_GRACE_MS, STALE_BOT_TAB_EVICTED_GRACE_MS }

const STALE_TAB_START_PASS_LIMIT = 200

class NoLongerClosable extends Error {}

async function retireSessionTab(
  host: StructuredAgentSessionHost,
  sessionId: OrcaSessionId,
  stillEligible: () => boolean
): Promise<boolean> {
  try {
    return await host.serialize(sessionId, async () => {
      if (!stillEligible() || !(await hasEmptyJournalQueue(host, sessionId))) {
        return false
      }
      await host.tabs.setSessionTabVisibility(sessionId, false, undefined, {
        check: () => {
          if (!stillEligible()) {
            throw new NoLongerClosable()
          }
        }
      })
      return true
    })
  } catch (error) {
    if (error instanceof NoLongerClosable) {
      return false
    }
    throw error
  }
}

/** Retires a succeeded, idle-released background automation run so it drops out of Activity at once. */
export async function closeFinishedAutomationRunSession(
  runtime: OrcaRuntimeService,
  host: StructuredAgentSessionHost,
  sessionId: string,
  reconcile: BotRunReconcile
): Promise<boolean> {
  try {
    if (
      host.deps.store.readOnly ||
      !isOrcaSessionId(sessionId) ||
      !reconcile.succeeded ||
      isSessionBusyOrObserved(runtime, host, sessionId) ||
      !host.deps.store.isSessionInBackground(sessionId)
    ) {
      return false
    }
    const record = host.deps.store.getRecord(sessionId)
    if (!record || !isNotClearedRecord(record)) {
      return false
    }
    const ids = sessionIdentityIds(host, sessionId)
    const syncOk = (): boolean => {
      const live = host.deps.store.getRecord(sessionId)
      return (
        live !== null &&
        isNotClearedRecord(live) &&
        !isSessionBusyOrObserved(runtime, host, sessionId) &&
        host.deps.store.isSessionInBackground(sessionId) &&
        isClosableBotHomeChat(runtime, host, reconcile.bot, sessionId, live, ids)
      )
    }
    if (!syncOk()) {
      return false
    }
    const itemsRev = runtime.parts.bots.botItems?.itemWrites?.value
    if (
      !(await hasNoOpenBotItems(runtime, reconcile.bot.id, ids.chatIds)) ||
      (await hasQueuedRecoverableSubmission(host, sessionId))
    ) {
      return false
    }
    return await retireSessionTab(
      host,
      sessionId,
      () => syncOk() && runtime.parts.bots.botItems?.itemWrites?.value === itemsRev
    )
  } catch (error) {
    console.warn('[bots] could not close a finished run', error)
    return false
  }
}

/** Releases an idle automation run and immediately retires clean succeeded background runs. */
export async function releaseAndCloseAutomationRun(
  runtime: OrcaRuntimeService,
  host: StructuredAgentSessionHost | null | undefined,
  sessionId: string,
  reconcile: BotRunReconcile | undefined
): Promise<void> {
  await host
    ?.releaseIdleSession(sessionId)
    .catch((error: unknown) => console.warn('[bots] could not release a finished run', error))
  if (host && reconcile) {
    await closeFinishedAutomationRunSession(runtime, host, sessionId, reconcile)
  }
}

/** Retires stale finished bot-home run tabs and orphaned released-worker tabs at host start. */
export async function closeStaleFinishedBotTabsOnStart(
  runtime: OrcaRuntimeService
): Promise<number> {
  const host = getStructuredAgentSessionHost()
  if (!host || host.deps.store.readOnly) {
    return 0
  }
  const botByHome = new Map<string, Bot>(
    runtime.parts.bots.records
      .list()
      .map((bot: Bot) => [folderWorkspaceKey(bot.folderWorkspaceId), bot])
  )
  const teammateTabs = runtime.parts.chats.teammateChatTabSessionIds()
  let closed = 0
  let attempted = 0
  for (const sessionId of host.deps.store.listVisibleSessionIds()) {
    if (attempted >= STALE_TAB_START_PASS_LIMIT) {
      break
    }
    if (
      !isOrcaSessionId(sessionId) ||
      isSessionBusyOrObserved(runtime, host, sessionId, teammateTabs)
    ) {
      continue
    }
    const record = host.deps.store.getRecord(sessionId)
    if (!isReleasedSettledRecord(record)) {
      continue
    }
    const bot =
      record.location.workspaceKind === 'folder'
        ? botByHome.get(record.location.workspaceId)
        : undefined
    const isStaleBotTab = bot !== undefined && isStaleBotTabAgeEligible(host, record)
    if (!isStaleBotTab && (bot || !isStaleOrphanWorkerTab(runtime, host, sessionId, record))) {
      continue
    }
    const ids = isStaleBotTab ? sessionIdentityIds(host, sessionId) : null
    const itemsRev = runtime.parts.bots.botItems?.itemWrites?.value
    const syncOk = (): boolean => {
      const live = host.deps.store.getRecord(sessionId)
      if (
        !isReleasedSettledRecord(live) ||
        isSessionBusyOrObserved(runtime, host, sessionId, teammateTabs) ||
        !host.deps.store.isSessionTabVisible(sessionId)
      ) {
        return false
      }
      return bot && ids
        ? isStaleBotTabAgeEligible(host, live) &&
            isClosableBotHomeChat(runtime, host, bot, sessionId, live, ids) &&
            runtime.parts.bots.botItems?.itemWrites?.value === itemsRev
        : isStaleOrphanWorkerTab(runtime, host, sessionId, live)
    }
    if (
      !syncOk() ||
      (bot && ids && !(await hasNoOpenBotItems(runtime, bot.id, ids.chatIds))) ||
      (await hasQueuedRecoverableSubmission(host, sessionId))
    ) {
      continue
    }
    attempted += 1
    try {
      if (await retireSessionTab(host, sessionId, syncOk)) {
        closed += 1
      }
    } catch (error) {
      host.deps.logger.warn('closing stale finished bot tab at host start failed', {
        scope: 'bot-finished-run-cleanup',
        sessionId,
        error
      })
    }
  }
  return closed
}
