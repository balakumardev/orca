// A Claude daemon job's workers run with CLAUDE_JOB_DIR=<jobs>/<first 8 of the job's session id>.
// The Claude hook script names that directory in this header (form field when it posts a form) so the
// host can tell a pane's own continued conversation from a worker another pane dispatched (#9236).
export const CLAUDE_JOB_HEADER = 'X-Orca-Claude-Job'
export const CLAUDE_JOB_ENVELOPE_FIELD = 'claudeJob'

const CLAUDE_JOB_ID = /^[0-9a-f]{8}$/

/** undefined: the hook names no job; null: it names one that cannot be a job directory. */
export function readClaudeJobMarker(envelope: Record<string, unknown>): string | null | undefined {
  const raw = envelope[CLAUDE_JOB_ENVELOPE_FIELD]
  if (raw === undefined || raw === '') {
    return undefined
  }
  return typeof raw === 'string' && CLAUDE_JOB_ID.test(raw) ? raw : null
}
