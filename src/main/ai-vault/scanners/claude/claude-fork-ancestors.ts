import { asRecord } from '../../parsing/session-record-fields'

// Other hops (`subprocess`, `clear`) say how a session started, not that its conversation was copied.
const FORK_HOPS: ReadonlySet<unknown> = new Set(['fork', 'branch'])
// The id becomes a file name beside the transcript, so nothing but a plain token may pass.
const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

/** Adds the sessions a `derived-from` record says this one was forked or branched from; array order carries no meaning. */
export function addClaudeForkAncestors(known: string[], sessions: unknown): void {
  if (!Array.isArray(sessions)) {
    return
  }
  for (const entry of sessions) {
    const hop = asRecord(entry)
    const id = hop?.id
    if (
      FORK_HOPS.has(hop?.via) &&
      typeof id === 'string' &&
      SESSION_ID_PATTERN.test(id) &&
      !known.includes(id)
    ) {
      known.push(id)
    }
  }
}
