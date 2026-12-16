#!/usr/bin/env node
// Build the sync PR title, body and metadata from FACTS ONLY (sync-facts.json, gates.json files and raw git output).
// Nothing a model wrote is used as a verification claim; model text appears only inside one block labelled as such.
//
// Usage: node make-pr-body.mjs --facts F --raw DIR --out DIR [--gates G1.json --gates G2.json ...] [--agent-rounds R.json]
// Env: PR_TITLE (base title from detect), RELEASE_URL, RUN_URL, REPO (owner/name), FULL_DIFF_ARTIFACT (name, optional),
//      RELEASE_WORKFLOW (path of custom-release.yml; default .github/workflows/custom-release.yml, relative to the cwd)
// Raw inputs in --raw: remerge.patch (restricted to files worth reviewing), numstat-old.txt, numstat-new.txt.
// Writes: pr-body.md, pr-title.txt, pr-meta.json.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { basename, dirname } from 'node:path'
import { keyLeakReport, roundPairs } from './pr-body-key-leaks.mjs'
import { modelEditsReport } from './pr-body-model-edits.mjs'
import { repairEditsCaveats } from './pr-body-repair-edits.mjs'

const args = process.argv.slice(2)
const opt = (name) => {
  const i = args.indexOf(name)
  return i === -1 ? undefined : args[i + 1]
}
const gateFiles = args.flatMap((a, i) => (a === '--gates' ? [args[i + 1]] : []))
const facts = JSON.parse(readFileSync(opt('--facts'), 'utf8'))
const rawDir = opt('--raw')
const outDir = opt('--out')
const read = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : '')

const BODY_LIMIT = 60000 // GitHub rejects bodies over 65536 characters
const GATE_ORDER = [
  'hygiene',
  'lint-caps',
  'hunk-survival',
  'install',
  'typecheck',
  'lint',
  'format',
  'unit',
  'unit-related',
  'localization',
  'e2e-ratchet',
  'mobile-web',
  'e2e'
]
const REPO = process.env.REPO || 'balakumardev/orca'
const RUN_URL = process.env.RUN_URL || ''
const stripFence = (s) => s.replace(/~{4,}/g, '~~~')
const esc = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ')

// ---- gates -------------------------------------------------------------------------------------------------
const gates = gateFiles
  .map((f) => ({ f, g: JSON.parse(readFileSync(f, 'utf8')) }))
  .flatMap(({ f, g }) => g.gates.map((x) => ({ ...x, runner: g.runner?.os, source: f })))
  .sort((a, b) => GATE_ORDER.indexOf(a.id) - GATE_ORDER.indexOf(b.id))
const gatesRan = gates.length > 0
const failedGates = gates.filter((g) => g.status === 'fail')
const icon = { pass: '✅', fail: '❌', skip: '⏭' }
// custom-gates.yml uploads Playwright's screenshots and error context as `e2e-results-<round>` when the e2e gate failed. The
// round is in the name of the directory that holds this gate's gates.json (gates-<round>-e2e).
const evidenceArtifact = (g) => {
  const m =
    g.id === 'e2e' && g.source ? basename(dirname(g.source)).match(/^gates-(\d+|pr)-e2e$/) : null
  return m ? `e2e-results-${m[1]}` : ''
}

// ---- does merging start a release? ----------------------------------------------------------------------------------
// Derived from the checked-out custom-release.yml, never assumed: today it is workflow_dispatch only, and the owner adds the
// `push:` trigger at the very end. 'yes' | 'no' | 'missing' (no such file) | 'unknown' (no YAML parser or unreadable file).
const RELEASE_WORKFLOW = process.env.RELEASE_WORKFLOW || '.github/workflows/custom-release.yml'
const yamlToJson = (path) => {
  const parsers = [
    [
      'python3',
      [
        '-I',
        '-c',
        'import sys, json, yaml\nprint(json.dumps(yaml.safe_load(open(sys.argv[1])), default=str))',
        path
      ]
    ],
    ['yq', ['-o=json', '.', path]]
  ]
  for (const [cmd, a] of parsers) {
    try {
      return JSON.parse(
        execFileSync(cmd, a, {
          encoding: 'utf8',
          timeout: 20000,
          stdio: ['ignore', 'pipe', 'ignore']
        })
      )
    } catch {
      /* parser missing or failed: try the next one */
    }
  }
  return undefined
}
// GitHub branch filter glob: `*` stays inside one path segment, `**` crosses segments. Everything else is literal.
const branchGlob = (pattern, name) => {
  const source = pattern
    .split('**')
    .map((part) =>
      part
        .split('*')
        .map((lit) => lit.replace(/[.+^${}()|[\]\\?]/g, '\\$&'))
        .join('[^/]*')
    )
    .join('.*')
  return new RegExp(`^${source}$`).test(name)
}
const releaseStartsOnPush = (path, branch) => {
  if (!existsSync(path)) {
    return 'missing'
  }
  const doc = yamlToJson(path)
  if (!doc || typeof doc !== 'object') {
    return 'unknown'
  }
  // YAML 1.1 parsers (PyYAML) read the key `on` as the boolean true, which JSON spells "true".
  const on = doc.on ?? doc.true ?? doc.True
  let push // undefined = no push trigger; null or an object = there is one
  if (typeof on === 'string') {
    push = on === 'push' ? null : undefined
  } else if (Array.isArray(on)) {
    push = on.includes('push') ? null : undefined
  } else if (on && typeof on === 'object') {
    push = 'push' in on ? on.push : undefined
  } else {
    return 'unknown'
  }
  if (push === undefined) {
    return 'no'
  }
  if (push && typeof push === 'object') {
    // A push trigger only counts when it can fire for a merge into the PR's base branch.
    if (Array.isArray(push.branches)) {
      let hit = false
      for (const b of push.branches.map(String)) {
        if (b.startsWith('!')) {
          if (branchGlob(b.slice(1), branch)) {
            hit = false
          }
        } else if (branchGlob(b, branch)) {
          hit = true
        }
      }
      return hit ? 'yes' : 'no'
    }
    if (Array.isArray(push['branches-ignore'])) {
      return push['branches-ignore'].some((b) => branchGlob(String(b), branch)) ? 'no' : 'yes'
    }
    if (push.tags || push['tags-ignore']) {
      return 'no'
    } // tag pushes only: a merge is a branch push
  }
  return 'yes'
}
const releaseState = releaseStartsOnPush(RELEASE_WORKFLOW, facts.base_branch || 'custom')
const handStart = `gh workflow run custom-release.yml --repo ${REPO} --ref custom`
const releaseSentence = {
  yes: 'Merging this PR publishes a release.',
  no: `Merging this PR does not publish by itself: start the release by hand with \`${handStart}\`.`,
  missing:
    'There is no `custom-release.yml` in this checkout, so merging this PR does not publish anything.',
  unknown: `Check the \`on:\` block of \`custom-release.yml\`: with a \`push:\` trigger a merge starts a release, otherwise start it by hand with \`${handStart}\`.`
}[releaseState]
const releaseChecklist = {
  yes: 'After the merge the release workflow publishes a build.',
  no: `After the merge, start the release by hand: \`${handStart}\`.`,
  missing:
    'There is no release workflow in this checkout, so nothing is published after the merge.',
  unknown: `After the merge, check whether the release started; if it did not, run \`${handStart}\`.`
}[releaseState]

// ---- what an agent round's exit means -------------------------------------------------------------------------------
// From the CLI's own numbers (exit code, stop reason, turn counts), never from the model's text. Whatever the exit, the round's
// edits are kept (scope-checked) and the gates judge the result; only a key leak throws them away.
const safeWord = (v) =>
  String(v ?? '')
    .replace(/[^A-Za-z0-9_.-]/g, '')
    .slice(0, 40)
const secs = (v) => Math.max(0, Math.min(999999, Math.floor(Number(v) || 0)))
const exitReason = (r) => {
  if (Number(r.key_leaks) > 0) {
    return 'the output contained the API key; edits discarded'
  }
  if (r.skipped === true) {
    return 'skipped; no file was left that a model may resolve'
  }
  if ([401, 402, 403].includes(Number(r.api_status))) {
    return `ended: the model API refused the call (HTTP ${Number(r.api_status)}); any edit made before that is kept`
  }
  if (r.stop === 'error_max_turns') {
    return 'ran out of turns; edits kept; gates decide'
  }
  // 125: the stall watchdog stopped the CLI (no transcript growth and no heartbeat of a long tool call) and no attempt after it finished.
  if (r.exit_code === 125) {
    return `stalled: no output for ${secs(r.quiet_s || r.stall_quiet_s)}s, stopped by the watchdog ${r.restarted === true ? '(a restarted attempt stalled again)' : '(too little wall clock was left to restart)'}; edits kept; gates decide`
  }
  if (r.exit_code === 124) {
    // The CLI printed no final record: the numbers come from its transcript, so say where the output stopped instead of "0 turns".
    return r.partial === true
      ? `hit the wall-clock limit after the last output at ${secs(r.last_event_s)}s of the run, silent for the final ${secs(r.quiet_s)}s; edits kept; gates decide`
      : 'hit the wall-clock limit; edits kept; gates decide'
  }
  if (r.output_parsed === false) {
    return `no readable output; edits kept; gates decide (exit ${safeWord(r.exit_code)})`
  }
  if (r.exit_code !== 0 || r.is_error) {
    return `ended with an error (exit ${safeWord(r.exit_code)}${r.stop ? `, ${safeWord(r.stop)}` : ''}); edits kept; gates decide`
  }
  return 'ok'
}
const exitCell = (r) =>
  exitReason(r) === 'ok' ? String(r.exit_code) : `${r.exit_code}: ${exitReason(r)}`

// ---- state -------------------------------------------------------------------------------------------------
const conflicts = facts.conflicts ?? []
const ciConflicts = conflicts.filter((c) =>
  c.resolution.startsWith('scripted: dropped upstream CI')
)
const otherConflicts = conflicts.filter(
  (c) => !c.resolution.startsWith('scripted: dropped upstream CI')
)
const roundsFile = opt('--agent-rounds')
const agentRounds =
  roundsFile && existsSync(roundsFile)
    ? JSON.parse(readFileSync(roundsFile, 'utf8'))
    : (facts.agent?.rounds ?? [])
const agentResolved = conflicts.filter((c) => c.resolution === 'agent')
const unresolved = facts.unresolved === true
const isTest = facts.is_test === true
const tag = facts.tag
const oldTag = facts.old_base_tag

let state = 'clean'
if (unresolved) {
  state = 'manual'
} else if (agentResolved.length > 0) {
  state = 'agent'
} else if (facts.outcome === 'scripted') {
  state = 'scripted'
}

const FULL_DIFF = process.env.FULL_DIFF_ARTIFACT || 'sync-review'
// Is a model's work in THIS candidate (a clean merge a model then repaired, or round 0 published after model rounds lost)?
const modelEdits = modelEditsReport({ facts, agentRounds, state, fullDiffArtifact: FULL_DIFF })
const summary = {
  clean: `Clean merge: git merged upstream ${tag} into \`${facts.base_branch}\` without a single conflict.${modelEdits.summaryNote}`,
  scripted: `Scripted merge: git reported ${conflicts.length} conflict(s), all settled by the deterministic rules in \`custom/scripts/sync-merge.sh\` (no model involved).${modelEdits.summaryNote}`,
  agent: `Agent-resolved merge: ${agentResolved.length} file(s) were conflicted in a way scripts cannot settle and were resolved by a cloud model. Treat those files as unreviewed code.`,
  manual: `NEEDS A MANUAL MERGE: ${facts.unresolved_files?.length ?? 0} file(s) are still unresolved and are committed WITH conflict markers on purpose. This PR cannot be merged as it stands.`
}[state]

// ---- the chosen round's gate JOB result (GATES_RESULT/GATES_FAILED, "0=x 1=y", from the workflow) ---------------------
// A gate job that was abandoned (no runner), cancelled or crashed leaves gates.json with zero failed gates (its e2e job never
// ran) or no gates.json at all, yet it is NOT green. The job result and its `failed` output decide, the same rule land uses
// (result == success and failed is the number 0). Without those variables (older callers, tests that render facts only) the
// gates.json files alone decide, exactly as before. An unresolved merge is a [needs manual merge] draft already.
const GATE_ROUND = (process.env.ROUND || '').trim()
const gateResultEnv = process.env.GATES_RESULT
const gateJobResult = GATE_ROUND ? (roundPairs(gateResultEnv)[GATE_ROUND] ?? '') : ''
const gateJobFailed = GATE_ROUND ? (roundPairs(process.env.GATES_FAILED)[GATE_ROUND] ?? '') : ''
const gateJobKnown =
  Boolean(GATE_ROUND) && gateResultEnv !== undefined && gateResultEnv.trim() !== ''
const gateJobFailedZero = /^\d+$/.test(gateJobFailed) && Number(gateJobFailed) === 0
const gateJobIncomplete =
  gateJobKnown && !unresolved && (gateJobResult !== 'success' || !gateJobFailedZero)
const gatesNotGreen = failedGates.length > 0 || gateJobIncomplete
const gateWord = (v) => v.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 40) || 'none'
const gateJobWhy =
  gateJobResult === 'success'
    ? /^\d+$/.test(gateJobFailed)
      ? 'the job reported failed gates'
      : 'it reported no failed-gate count'
    : 'a runner was probably lost, or the job was cancelled or crashed'

// ---- title / draft / labels --------------------------------------------------------------------------------
let title = process.env.PR_TITLE || `Sync upstream ${tag}`
if (state === 'manual') {
  title = `[needs manual merge] ${title}`
} else if (gatesNotGreen) {
  title = `[gates failed] ${title}`
}
const draft = isTest || state === 'manual' || gatesNotGreen
const caveats = [...(facts.caveats ?? [])]

// ---- automatic caveats --------------------------------------------------------------------------------------
if (gateJobIncomplete) {
  caveats.push(
    `The gates of round ${GATE_ROUND} did not finish green: job result '${gateWord(gateJobResult)}', failed gates '${gateWord(gateJobFailed)}' (${gateJobWhy}). The gate table below shows only what ran; this PR stays a draft until a run reports the gates green.`
  )
}
if (!gatesRan) {
  caveats.push(
    `No gates were run on this candidate${state === 'manual' ? ' (an unresolved merge is not worth testing).' : '.'}`
  )
}
for (const g of gates) {
  if (g.status === 'fail') {
    const evidence = evidenceArtifact(g)
    caveats.push(
      `Gate failed: ${g.name}. The output tail is in the gates section below.${evidence ? ` Playwright screenshots and error context: artifact \`${evidence}\` of${RUN_URL ? ` [this run](${RUN_URL})` : ' this run'} (kept 7 days).` : ''}`
    )
  }
  if (g.status === 'skip' && !/only runs on pull requests/.test(g.note || '')) {
    caveats.push(`Gate skipped: ${g.name}${g.note ? ` (${g.note})` : ''}.`)
  }
  for (const w of g.warnings ?? []) {
    caveats.push(g.id === 'lint-caps' ? `Near a lint cap: ${w}` : `${g.name}: ${w}`)
  }
}
if (conflicts.some((c) => c.path === 'src/renderer/src/components/sidebar/index.tsx')) {
  caveats.push(
    'src/renderer/src/components/sidebar/index.tsx was conflicted: where new upstream sidebar sections are placed in our stacked layout is not covered by any test. Open the app and look at the sidebar.'
  )
}
if (gatesRan && !gates.some((g) => g.id === 'e2e' && g.status === 'pass')) {
  caveats.push(
    'The Playwright e2e specs for our customizations did NOT pass or did not run. Do not rely on this PR for UI behaviour.'
  )
}
if ((facts.scripted?.upstream_ci_removed ?? 0) > 0) {
  caveats.push(
    `${facts.scripted.upstream_ci_removed} upstream CI file(s) under .github/workflows or dependabot config were removed again (the fork carries none; ${facts.scripted.upstream_ci_new ?? 0} new in ${tag}).`
  )
}
if ((facts.scripted?.our_wins_restored ?? []).length > 0) {
  caveats.push(
    `Upstream also changed these paths where our side always wins; upstream's change was discarded: ${facts.scripted.our_wins_restored.join(', ')}.`
  )
}
if ((facts.drift ?? []).length > 0) {
  caveats.push(
    `${facts.drift.length} file(s) differ from upstream ${tag} although no customization commit touched them (a rename that carried our edit, or a contributor change): ${facts.drift.slice(0, 15).join(', ')}${facts.drift.length > 15 ? ', ...' : ''}.`
  )
}
for (const r of agentRounds) {
  if (r.stop === 'error_max_turns') {
    caveats.push(
      `Agent round ${r.round} ran out of turns (${r.turns}/${r.max_turns}); its edits were kept and the gates judged the result.`
    )
  } else if (exitReason(r) !== 'ok' && Number(r.key_leaks) === 0) {
    caveats.push(`Agent round ${r.round} ${exitReason(r)}; see the model block.`)
  } else if (r.stalled === true && r.restarted === true && Number(r.key_leaks) === 0) {
    caveats.push(
      `Agent round ${r.round} went silent for ${secs(r.stall_quiet_s)}s once; the watchdog stopped it and a fresh attempt carried on from its edits in the same round.`
    )
  }
}
// A repair round may edit files that were not conflicted, and add new ones (pr-body-repair-edits.mjs): the resolution diff below does not show them.
caveats.push(...repairEditsCaveats({ facts, fullDiffArtifact: FULL_DIFF }))
// Key leaks: the caveats here and the banner at the top of the body (pr-body-key-leaks.mjs). The job results are data, not model text.
const roundResults = roundPairs(process.env.AGENT_RESULTS)
const keyLeaks = keyLeakReport({
  agentRounds,
  leakEnv: roundPairs(process.env.AGENT_KEY_LEAKS),
  roundResults,
  roundsDir: process.env.ROUNDS_DIR || ''
})
caveats.push(...keyLeaks.caveats, ...modelEdits.caveats)
for (const [round, result] of Object.entries(roundResults)) {
  if (result === 'failure' || result === 'cancelled') {
    caveats.push(
      `Agent round ${round} did not finish (job result: ${result}). It could not start or it crashed; see the run. This PR carries the best candidate that exists without it.`
    )
  }
}
if (
  state === 'manual' &&
  agentRounds.length === 0 &&
  !Object.values(roundResults).some((r) => r === 'failure' || r === 'cancelled')
) {
  caveats.push(
    'The cloud agent did not run (skip_agent was set). The merge is exactly what the scripts could settle.'
  )
}
if (isTest) {
  caveats.push(
    `This is a TEST run: custom/BASE ${facts.tag_is_release ? `was set to ${tag}` : 'was left unchanged'}, and the PR is a draft against \`${facts.base_branch}\`.`
  )
}

// ---- key-leak banner: the first thing in the body ----------------------------------------------------------------
const leakBanner = keyLeaks.banner

// ---- model-written block -----------------------------------------------------------------------------------
let modelBlock = ''
if (agentRounds.length > 0) {
  const total = agentRounds.reduce((s, r) => s + Number(r.estimated_cost_usd || 0), 0)
  modelBlock += '### Cloud agent (model-written, unverified)\n\n'
  modelBlock +=
    '| Round | Mode | Model | Turns | Tokens in / out | Est. cost | Wall | Exit |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n'
  for (const r of agentRounds) {
    const lb = r.partial === true ? '≥' : '' // a partial round: rebuilt from the transcript, so a lower bound
    modelBlock += `| ${r.round} | ${r.mode} | \`${r.model}\` | ${lb}${r.turns}${r.max_turns ? `/${r.max_turns}` : ''} | ${lb}${r.input_tokens}${r.cached_tokens === undefined ? '' : ` (${r.cached_tokens} cached)`} / ${lb}${r.output_tokens} | ${lb}$${Number(r.estimated_cost_usd).toFixed(3)} | ${r.wall_s}s | ${esc(exitCell(r))} |\n`
  }
  if (agentRounds.some((r) => r.partial === true)) {
    modelBlock +=
      '\nA figure marked ≥ is a lower bound: the CLI was stopped before it printed its final record, so turns and tokens are rebuilt from its transcript (`agent-transcript.jsonl` in the `round-N` artifact).\n'
  }
  // The stop check is a script (agent-stop-check.sh), not the model: it refuses the model's stop while conflict markers, a file over its line cap
  // or `pnpm tc` are red. Its green is NOT the gates, which still decide; the line says how often it refused and why it finally let go.
  const stopEnds = {
    green: 'every check was green at the last stop attempt',
    'block-cap': 'gave up at its block limit, so a check may still have been red',
    'time-budget': 'its time budget ran out, so a check may still have been red',
    'check-timeout': 'a check hit its time limit',
    'no-progress': 'a check failed twice in the same way and was waived',
    'out-of-scope': 'typecheck was red only in files the round may not edit',
    'hook-error': 'the check itself failed (it fails open)',
    'ended-blocked':
      'the round ended while it was refusing the stop (the wall clock or the CLI ended it)',
    'never-ran': 'the CLI never ran it',
    unreadable: 'what it left behind could not be read'
  }
  const stopGroups = ['conflict-markers', 'lint-caps', 'typecheck', 'e2e']
  const stopLines = agentRounds
    .filter((r) => r.stop_hook && r.stop_hook.installed === true)
    .map((r) => {
      const h = r.stop_hook
      const groups = (Array.isArray(h.groups) ? h.groups : [])
        .filter((g) => stopGroups.includes(g))
        .join(', ')
      return `round ${r.round}: ${Number(h.blocks) || 0} block(s)${groups ? ` (${groups})` : ''}, ${stopEnds[h.outcome] ?? 'ended for a reason this report does not know'}`
    })
  if (stopLines.length > 0) {
    modelBlock += `\nStop check (a script, not the model; the gates still decide): ${stopLines.join('; ')}.\n`
  }
  // The Playwright wrapper the model could run (agent-e2e.sh): Linux under Xvfb, a proxy for the macOS check that decides.
  const e2eVerdicts = ['GREEN', 'RED', 'NOT-RUN', 'TIMED-OUT']
  const e2eLines = agentRounds
    .filter((r) => r.e2e && r.e2e.installed === true)
    .map(
      (r) =>
        `round ${r.round}: ${secs(r.e2e.runs)} run(s)${e2eVerdicts.includes(r.e2e.last) ? `, last ${r.e2e.last}` : ''}`
    )
  if (e2eLines.length > 0) {
    modelBlock += `\nPlaywright runs by the model (\`agent-e2e\`: Linux under Xvfb, a proxy for the macOS check that decides): ${e2eLines.join('; ')}.\n`
  }
  for (const r of agentRounds) {
    if (
      r.stop_hook?.installed === true &&
      ['never-ran', 'hook-error', 'unreadable'].includes(r.stop_hook.outcome)
    ) {
      caveats.push(
        `Agent round ${r.round}: the stop check ${r.stop_hook.outcome === 'never-ran' ? 'never ran' : 'failed'}, so the round ended when the model said it was done.`
      )
    }
  }
  const priced = agentRounds.filter(
    (r) => r.price_in !== undefined && Number(r.input_tokens) + Number(r.output_tokens) > 0
  )
  if (priced.length > 0) {
    const rates = [...new Map(priced.map((r) => [r.model, r])).values()]
      .map(
        (r) =>
          `${esc(String(r.model).split('/').pop())}: $${r.price_in} in / $${r.price_cached} cached / $${r.price_out} out`
      )
      .join('; ')
    modelBlock += `\nEstimated total: $${total.toFixed(3)}, from the tokens the CLI reported, at per-million-token prices of the built-in price table (${rates}), cached input at the cached rate. The exact bill is in the OCGO account.\n\n`
  } else {
    modelBlock += `\nEstimated total: $${total.toFixed(3)}.\n\n`
  }
  const last = agentRounds.at(-1)
  const unsure = agentRounds.flatMap((r) =>
    (r.report || '')
      .split('\n')
      .filter((l) => /UNSURE:/i.test(l))
      .map((l) => stripFence(l.trim()))
  )
  modelBlock +=
    '> The text below was written by a language model. No script checked any statement in it. The scripted facts are the sections above.\n\n'
  if (unsure.length > 0) {
    modelBlock += `Flagged as unsure by the model (verbatim):\n\n~~~~text\n${unsure.join('\n')}\n~~~~\n\n`
  }
  modelBlock += `<details><summary>The model's own final report (round ${last.round}, unverified)</summary>\n\n~~~~text\n${stripFence(last.report || '(empty)')}\n~~~~\n\n</details>\n`
}

// ---- sections ----------------------------------------------------------------------------------------------
const gatesTable = gatesRan
  ? `| | Gate | Seconds | Runner | Note |\n| --- | --- | --- | --- | --- |\n${gates.map((g) => `| ${icon[g.status]} | ${esc(g.name)} | ${g.seconds} | ${g.runner ?? ''} | ${esc(g.note || '')} |`).join('\n')}\n`
  : '_Not run._\n'
const failTails = failedGates
  .map(
    (g) =>
      `<details><summary>${esc(g.name)}: output tail (exit ${g.exit_code})</summary>\n\n~~~~text\n${stripFence(g.output_tail || '')}\n~~~~\n\n</details>`
  )
  .join('\n\n')

const conflictRows = otherConflicts.map(
  (c) =>
    `| \`${c.path}\` | ${c.kind} | ${c.hunks} | ${esc(c.resolution)}${c.decision ? ` (${esc(c.decision)} the file)` : ''} |`
)
if (ciConflicts.length > 0) {
  conflictRows.push(
    `| ${ciConflicts.length} upstream CI file(s) (\`.github/workflows/*\`, modify/delete) | deleted-by-us | - | scripted: dropped (the fork carries no upstream CI) |`
  )
}
const conflictTable =
  conflicts.length > 0
    ? `| File | Kind | Hunks | Resolution |\n| --- | --- | --- | --- |\n${conflictRows.join('\n')}\n`
    : '_No conflicts._\n'

// numstat footprint: our change relative to the old base vs relative to the new tag
const parseNumstat = (text) => {
  const map = new Map()
  for (const line of text.split('\n')) {
    const [a, d, ...rest] = line.split('\t')
    if (rest.length === 0) {
      continue
    }
    map.set(rest.join('\t'), [a === '-' ? 0 : Number(a), d === '-' ? 0 : Number(d)])
  }
  return map
}
const oldStat = parseNumstat(read(`${rawDir}/numstat-old.txt`))
const newStat = parseNumstat(read(`${rawDir}/numstat-new.txt`))
const footprintPaths = [...newStat.keys()].filter((p) => oldStat.has(p))
const sum = (m, keys, i) => keys.reduce((s, k) => s + (m.get(k)?.[i] ?? 0), 0)
const changed = footprintPaths.filter((p) => oldStat.get(p).join() !== newStat.get(p).join())
let footprint = `Our files that still exist: ${footprintPaths.length}. Lines we add / remove relative to upstream: **+${sum(newStat, footprintPaths, 0)} / -${sum(newStat, footprintPaths, 1)}** now, +${sum(oldStat, footprintPaths, 0)} / -${sum(oldStat, footprintPaths, 1)} on ${oldTag}.\n`
if (changed.length > 0) {
  footprint += `\nFiles where the size of our change moved (${changed.length}):\n\n| File | On ${oldTag} | Now |\n| --- | --- | --- |\n`
  footprint += changed
    .slice(0, 40)
    .map(
      (p) =>
        `| \`${p}\` | +${oldStat.get(p)[0]} / -${oldStat.get(p)[1]} | +${newStat.get(p)[0]} / -${newStat.get(p)[1]} |`
    )
    .join('\n')
  if (changed.length > 40) {
    footprint += `\n| ... ${changed.length - 40} more | | |`
  }
  footprint += '\n'
} else {
  footprint +=
    '\nThe size of our change is identical in every file: upstream did not move anything we depend on.\n'
}
const missing = [...oldStat.keys()].filter(
  (p) => !newStat.has(p) && !/^\.github\/|^custom\//.test(p)
)
if (missing.length > 0) {
  footprint += `\nFiles our patches changed that no longer differ from upstream (the customization is now redundant or was dropped): ${missing
    .slice(0, 20)
    .map((p) => `\`${p}\``)
    .join(', ')}.\n`
}

const handDecisions = state === 'agent' || state === 'manual' || otherConflicts.length > 0
const checklist = [
  state === 'manual'
    ? 'Resolve the files listed above locally (see "How to resolve"), delete `custom/UNRESOLVED-MERGE.txt`, push, mark the PR ready and rename it.'
    : null,
  handDecisions
    ? 'Read the "Merge resolution diff" section: it is exactly what the resolution decided (the merge commit against git\'s own auto-merge).'
    : null,
  'Check the customization footprint table: a changed row means upstream moved code our patches sit on.',
  failedGates.length > 0
    ? 'Look at every failed gate output before anything else.'
    : gateJobIncomplete
      ? `The gates of round ${GATE_ROUND} did not finish reporting; wait for or trigger a run that reports them green.`
      : 'Gates are green; they are scripts, not opinions.',
  agentResolved.length > 0
    ? 'Read the agent-resolved files in full. A model decided those hunks.'
    : null,
  modelEdits.checklistItem,
  handDecisions
    ? 'Run the app from this branch if a conflicted file is user-visible (sidebar, Activity, shortcuts).'
    : null,
  `Merge with a MERGE COMMIT. ${releaseChecklist}`
]
  .filter(Boolean)
  .map((l) => `- [ ] ${l}`)
  .join('\n')

const resolveRecipe =
  state === 'manual'
    ? `
### How to resolve

The branch holds a real merge commit (parents: \`${facts.base_branch}\` and a link commit that carries upstream ${tag}) whose conflicted files still contain conflict markers. Finish it in place, do not start a new merge, and never force-push:

\`\`\`bash
gh pr checkout <this PR number> --repo ${REPO}
# edit the files listed in custom/UNRESOLVED-MERGE.txt until no <<<<<<< / ||||||| / ======= / >>>>>>> lines remain
git rm custom/UNRESOLVED-MERGE.txt
git add -A && git commit -m "Resolve upstream ${tag} conflicts"
git push
\`\`\`

Then mark the PR ready for review and remove the \`[needs manual merge]\` prefix from the title. Unresolved files:
${(facts.unresolved_files ?? []).map((f) => `- \`${f}\``).join('\n')}
`
    : ''

const testNote = isTest
  ? `
> **TEST RUN.** Opened by a rehearsal dispatch (ref \`${tag}\`, base \`${facts.base_branch}\`). Close this PR and delete branch \`${facts.branch}\` when done. To exercise the model job, dispatch **custom-sync** from \`custom\` with \`ref=<upstream ref>\`, \`base_branch=<a throwaway branch>\`: jobs that use environment \`agent\` run only from \`custom\`.
`
  : ''

// ---- diff section with a size budget -----------------------------------------------------------------------
const remerge = read(`${rawDir}/remerge.patch`)
const fixed =
  [
    leakBanner,
    summary,
    caveats.join('\n'),
    gatesTable,
    failTails,
    conflictTable,
    footprint,
    modelBlock,
    checklist,
    resolveRecipe,
    testNote
  ].join('\n').length + 4000
const diffBudget = Math.max(2500, Math.min(28000, BODY_LIMIT - fixed))
let diffSection
if (state === 'manual') {
  diffSection =
    '_The conflicted files are committed with their conflict markers, so there is no resolution to diff. Resolve them as described below._\n'
} else if (!remerge.trim()) {
  diffSection =
    state === 'clean'
      ? `_Clean merge: git made every merge decision, so there is no resolution diff.${modelEdits.diffNote}_\n`
      : `_No resolution diff (no conflict was resolved by hand or by the agent).${modelEdits.diffNote}_\n`
} else {
  const cut = remerge.length > diffBudget
  const shown = cut
    ? `${remerge.slice(0, diffBudget).replace(/\n[^\n]*$/, '')}\n... [truncated: ${remerge.length - diffBudget} more characters]\n`
    : remerge
  diffSection = `\`git show --remerge-diff <merge commit>\` restricted to the files that were conflicted (lines starting with \`-\` come from git's auto-merge, \`+\` is what the resolution kept).${cut ? ` **Truncated** to ${diffBudget} characters; the full diff, including every file, is in the \`${process.env.FULL_DIFF_ARTIFACT || 'sync-review'}\` artifact of [this run](${RUN_URL}).` : ''}\n\n~~~~~~diff\n${shown.replace(/~{6,}/g, '~~~~~')}\n~~~~~~\n`
}

const upstreamLink =
  process.env.RELEASE_URL || `https://github.com/stablyai/orca/commit/${facts.upstream_sha}`
const compareLink = facts.tag_is_release
  ? `https://github.com/stablyai/orca/compare/${oldTag}...${tag}`
  : ''
const gateJobNote = gateJobIncomplete
  ? `_The gates job of round ${GATE_ROUND} did not finish green (job result \`${gateWord(gateJobResult)}\`, failed gates \`${gateWord(gateJobFailed)}\`): the table shows only the gates that reported._\n\n`
  : ''
const body = `${leakBanner}**Merge with a MERGE COMMIT (squash is disabled). ${releaseSentence}**
${testNote}
## ${state === 'manual' ? 'Needs a manual merge' : 'Upstream sync'}: ${tag}

${summary}

- Upstream: [${tag}](${upstreamLink})${compareLink ? ` ([compare ${oldTag}...${tag}](${compareLink}))` : ''}, commit \`${String(facts.upstream_sha).slice(0, 12)}\`
- Upstream commits merged: **${facts.upstream_commits}** (\`git rev-list --count ${String(facts.base_sha).slice(0, 8)}..${String(facts.upstream_sha).slice(0, 8)}\`)
- \`custom/BASE\`: ${oldTag} -> ${facts.tag_is_release ? tag : `${oldTag} (unchanged, not a release tag)`}
- Merge commit \`${String(facts.merge_sha).slice(0, 12)}\`, parents: \`${facts.base_branch}\` ${String(facts.base_sha).slice(0, 8)} and the link commit \`${String(facts.link_sha).slice(0, 8)}\` (tree identical to ${tag}; it only makes ${oldTag} the merge base)
- Our files (diff of ${oldTag} against ${facts.base_branch}): ${facts.our_files_count}

## Caveats to review

${caveats.length > 0 ? caveats.map((c) => `- ${c}`).join('\n') : '- None found by the scripts.'}

## Gates

Real exit codes from \`custom/scripts/run-gates.sh\`, run by a script on the merge commit (not by a model).

${gateJobNote}${gatesTable}
${failTails}

## Conflicted files

${conflictTable}
## Merge resolution diff

${diffSection}
## Customization footprint

${footprint}
${modelBlock ? `\n## What the model did\n\n${modelBlock}\n` : ''}${resolveRecipe}
## How to review

${checklist}

**Merge with a MERGE COMMIT (squash is disabled). ${releaseSentence}**

<sub>Generated by [custom-sync](${RUN_URL}) from facts only. PRs opened with the workflow token do not trigger other workflows, so the gates above were run by the sync run itself.</sub>
`

writeFileSync(`${outDir}/pr-body.md`, body)
writeFileSync(`${outDir}/pr-title.txt`, `${title}\n`)
const labels = ['upstream-sync']
// Only when the published candidate carries a model round that ran (pr-body-model-edits.mjs): round 0 (sync-merge.sh finish, no model)
// records the marker-free conflicts it leaves as git placed them with resolution `agent` too, which labelled the crashed v1.4.274 sync
// (PR #75, no agent round record at all) agent-resolved; and round 0 can be published after model rounds whose candidates lost.
if (modelEdits.agentResolved) {
  labels.push('agent-resolved')
}
writeFileSync(
  `${outDir}/pr-meta.json`,
  JSON.stringify({
    state,
    draft,
    labels,
    title,
    gates_status:
      state === 'manual' || gatesNotGreen ? 'failure' : !gatesRan ? 'pending' : 'success',
    gates_failed: failedGates.map((g) => g.id),
    unresolved,
    body_chars: body.length
  })
)
console.error(`PR body: ${body.length} characters, state=${state}, draft=${draft}`)
