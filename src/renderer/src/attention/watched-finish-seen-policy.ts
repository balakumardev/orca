/** Flip to true to restore upstream: an agent turn finishing on an already-visible screen counts as seen at once. */
export const WATCHED_FINISH_COUNTS_AS_SEEN = false

/** A passive rescan of an unchanged screen must not ack a finish; a parked scan's retry keeps the verdict the parked scan had. */
export function shouldAckAgentTurnsOnScan(scan: {
  arrived: boolean
  force: boolean
  resumesParkedScan: boolean
  parkedAckTurns: boolean | undefined
}): boolean {
  if (WATCHED_FINISH_COUNTS_AS_SEEN) {
    return true
  }
  return scan.resumesParkedScan ? scan.parkedAckTurns === true : scan.arrived || scan.force
}
