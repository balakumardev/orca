// The caveat about what the repair rounds changed outside the conflicted files, for make-pr-body.mjs. The resolution diff of the PR covers only
// the conflicted files, so a reviewer is told which other files a model edited, which of them are upstream files no customization of ours owns
// (the broad scope of a repair round: any regular file of the release that is not on REPAIR_EDIT_DENY_PATTERNS, lib.sh), and which files it
// added. A model can make a gate pass by weakening a test, so the tests among the edits are named. Every input is data in the facts.
const strings = (value) => (Array.isArray(value) ? value.filter((p) => typeof p === 'string') : [])
const isTest = (p) =>
  /\.(test|spec)\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(p) || p.startsWith('tests/')
const list = (a) =>
  `${a
    .slice(0, 12)
    .map((p) => `\`${p}\``)
    .join(', ')}${a.length > 12 ? `, and ${a.length - 12} more` : ''}`

export function repairEditsCaveats({ facts, fullDiffArtifact }) {
  const edits = strings(facts.repair_edits)
  const upstreamEdits = strings(facts.repair_upstream_edits)
  const added = strings(facts.repair_new_files)
  const caveats = []
  if (edits.length > 0) {
    const tests = edits.filter(isTest)
    const testNote =
      tests.length > 0
        ? ` ${tests.length} of them ${tests.length === 1 ? 'is a test or spec' : 'are tests or specs'} (${list(tests)}): a model can turn a gate green by weakening a test, so read those edits first.`
        : ''
    const upstreamNote =
      upstreamEdits.length > 0
        ? ` ${upstreamEdits.length} of them ${upstreamEdits.length === 1 ? 'is a file' : 'are files'} of upstream's release that no customization of ours owns (${list(upstreamEdits)}): the repair round found the cause there, so check that each edit is the smallest one that fixes the failing check.`
        : ''
    caveats.push(
      `Repair round(s) edited ${edits.length} file(s) that were not conflicted: ${list(edits)}. The resolution diff below does not show them; the full diff is in the \`${fullDiffArtifact}\` artifact.${testNote}${upstreamNote}`
    )
  }
  if (added.length > 0) {
    caveats.push(
      `Repair round(s) added ${added.length} new file(s) under src/: ${list(added)}. They are new code that no review has seen and they are not in the resolution diff; read each one in full (the full diff is in the \`${fullDiffArtifact}\` artifact).`
    )
  }
  return caveats
}
