import type { AutomationBotTarget } from '#shared/automations/automation-definition'
import type { Bot } from '../../shared/bot-types'
import { isTeamShareId } from '#shared/bots/sharing/bot-share-role'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

/** Why an automation can't run for its person now: the team that gave them the bot no longer does. One
 *  the owner resumed after removing their share runs. */
export function automationPersonRefusal(
  runtime: OrcaRuntimeService,
  bot: Pick<Bot, 'id' | 'shares'>,
  target: Pick<AutomationBotTarget, 'home'> | undefined
): string | null {
  const accountId = target?.home
  const throughTeam = bot.shares?.some(
    (share) =>
      share.kind === 'account' && share.accountId === accountId && isTeamShareId(share.shareId)
  )
  if (!accountId || !throughTeam) {
    return null
  }
  const access = runtime.parts.bots.records.shareRoles.accessOf({ botId: bot.id, accountId })
  return access === 'none' || access === 'paused'
    ? 'The person this automation is for no longer has this bot.'
    : null
}

export function automationHomeWithRefusal(
  runtime: OrcaRuntimeService,
  bot: Pick<Bot, 'id' | 'shares'>,
  target: Pick<AutomationBotTarget, 'home'> | undefined,
  homeOf: (bot: Pick<Bot, 'id'>, target: Pick<AutomationBotTarget, 'home'> | undefined) => unknown
): unknown {
  const refusal = automationPersonRefusal(runtime, bot, target)
  if (refusal) {
    throw new Error(refusal)
  }
  return homeOf(bot, target)
}
