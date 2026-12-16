// The chosen round's gate JOB result (GATES_RESULT/GATES_FAILED, "0=x 1=y", from custom-sync.yml), for make-pr-body.mjs.
// A gate job that was abandoned (no runner), cancelled or crashed can leave gates.json with zero failed gates (its e2e job never
// ran) or no gates.json at all, yet it is NOT green. The job result and its `failed` output decide, the same rule land uses:
// result == success and failed is the number 0. Without those variables (older callers, tests) the gates.json files alone decide.
// An unresolved merge is a [needs manual merge] draft already, so the check does not apply to it.
import { roundPairs } from './pr-body-key-leaks.mjs'

const word = (v) =>
  String(v)
    .replace(/[^A-Za-z0-9_.-]/g, '')
    .slice(0, 40) || 'none'

export function gateJobReport(env, { unresolved, failedGates }) {
  const round = (env.ROUND || '').trim()
  const results = env.GATES_RESULT
  const result = round ? (roundPairs(results)[round] ?? '') : ''
  const failed = round ? (roundPairs(env.GATES_FAILED)[round] ?? '') : ''
  const known = Boolean(round) && results !== undefined && results.trim() !== ''
  const zero = /^\d+$/.test(failed) && Number(failed) === 0
  const incomplete = known && !unresolved && (result !== 'success' || !zero)
  const why =
    result === 'success'
      ? /^\d+$/.test(failed)
        ? 'the job reported failed gates'
        : 'it reported no failed-gate count'
      : 'a runner was probably lost, or the job was cancelled or crashed'
  return {
    notGreen: failedGates.length > 0 || incomplete,
    caveats: incomplete
      ? [
          `The gates of round ${round} did not finish green: job result '${word(result)}', failed gates '${word(failed)}' (${why}). The gate table below shows only what ran; this PR stays a draft until a run reports the gates green.`
        ]
      : [],
    checklistItem: incomplete
      ? `The gates of round ${round} did not finish reporting; wait for or trigger a run that reports them green.`
      : '',
    tableNote: incomplete
      ? `_The gates job of round ${round} did not finish green (job result \`${word(result)}\`, failed gates \`${word(failed)}\`): the table shows only the gates that reported._\n\n`
      : ''
  }
}
