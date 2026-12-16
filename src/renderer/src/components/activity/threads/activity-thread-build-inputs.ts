import type { ActivityThreadInputs } from './activity-thread-projection'

export function sameActivityBuildInputs(a: ActivityThreadInputs, b: ActivityThreadInputs): boolean {
  return (
    a.storeData === b.storeData &&
    a.agentStatusEpoch === b.agentStatusEpoch &&
    a.chatNames === b.chatNames &&
    a.scope === b.scope
  )
}
