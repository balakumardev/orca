#!/usr/bin/env bash
# Test for the sync PR renderer (custom/scripts/make-pr-body.mjs) with made-up facts and gate results.
# Run: bash custom/scripts/test/test-pr-body.sh      (needs node, jq; python3 with PyYAML or yq for the release-trigger cases)
#
# Covers: the release sentence follows the on: block of custom-release.yml (no push trigger, push trigger, push that cannot
# fire for the base branch, string and list forms, missing file, no parser); the link to the Playwright evidence artifact; the
# gate warning prefix; what an agent round's exit means (ran out of turns); the repair-edit caveat, and the wording the broad repair scope adds to
# it (the edits to upstream files no customization owns, the new files under src/, and none of that without such edits).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="$(cd "$here/.." && pwd)/make-pr-body.mjs"
for tool in node jq; do command -v "$tool" >/dev/null 2>&1 || { echo "missing tool: $tool"; exit 2; }; done
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

fails=0
ok() { printf 'ok   %s\n' "$1"; }
bad() { printf 'FAIL %s\n' "$1"; fails=$((fails + 1)); }
has() { grep -q -F -- "$2" "$1"; } # FILE TEXT

# ---- inputs --------------------------------------------------------------------------------------------------------
cat > "$tmp/facts.json" <<'JSON'
{"schema":1,"tag":"v9.9.9","old_base_tag":"v9.9.8","base_branch":"custom","tag_is_release":true,"is_test":false,
 "outcome":"conflicts","unresolved":false,"upstream_sha":"1111111111111111111111111111111111111111",
 "base_sha":"2222222222222222222222222222222222222222","merge_sha":"3333333333333333333333333333333333333333",
 "link_sha":"4444444444444444444444444444444444444444","upstream_commits":3,"our_files_count":2,
 "conflicts":[{"path":"src/a.ts","kind":"content","hunks":1,"resolution":"agent"},{"path":"src/gone.ts","kind":"deleted-by-them","hunks":0,"resolution":"agent","decision":"deleted"}],"caveats":[],
 "scripted":{"upstream_ci_removed":0,"our_wins_restored":[]},"drift":[],
 "repair_edits":["src/owned.ts","tests/e2e/owned.spec.ts"]}
JSON
mkdir -p "$tmp/gates-2-static" "$tmp/gates-2-e2e" "$tmp/raw"
cat > "$tmp/gates-2-static/gates.json" <<'JSON'
{"schema":1,"mode":"sync","runner":{"os":"Linux"},"gates":[
 {"id":"mobile-web","name":"Mobile web bundle (build:mobile-web)","status":"pass","exit_code":0,"seconds":95,"note":"","warnings":[],"output_tail":""},
 {"id":"unit","name":"Unit tests for the directories in scope","status":"pass","exit_code":0,"seconds":120,"note":"n","warnings":["The first unit run threw an unhandled error that did not reproduce: src/x.test.ts passed on a re-run."],"output_tail":""},
 {"id":"hunk-survival","name":"Our lines survive the merge (advisory)","status":"pass","exit_code":0,"seconds":9,"note":"1 upstream file(s) we modified checked, 1 with lines of ours lost","warnings":["`src/old/List.tsx` -> `src/new/List.tsx`: 2 of 7 significant lines we added are missing from the merged file, e.g. `useFollowHook({`"],"output_tail":""},
 {"id":"lint-caps","name":"Lint line caps on files we touch","status":"pass","exit_code":0,"seconds":0,"note":"","warnings":["src/big.ts: 296/300 lines (within 10 of the cap)"],"output_tail":""}]}
JSON
cat > "$tmp/gates-2-e2e/gates.json" <<'JSON'
{"schema":1,"mode":"sync","runner":{"os":"macOS"},"gates":[
 {"id":"e2e","name":"Playwright e2e specs in scope","status":"fail","exit_code":1,"seconds":159,"note":"","warnings":[],"output_tail":"1 failed"}]}
JSON
cat > "$tmp/rounds.json" <<'JSON'
[{"round":1,"mode":"first","model":"m-flash","tier":"flash","max_turns":64,"exit_code":0,"wall_s":199,"key_leaks":0,"turns":58,"stop":"success","is_error":false,"output_parsed":true,"input_tokens":100,"output_tokens":10,"estimated_cost_usd":0.2,"report":"ok"},
 {"round":2,"mode":"repair","model":"m-flash","tier":"flash","max_turns":60,"exit_code":1,"wall_s":228,"key_leaks":0,"turns":61,"stop":"error_max_turns","is_error":true,"output_parsed":true,"input_tokens":300,"output_tokens":20,"estimated_cost_usd":0.6,"report":"stopped"}]
JSON

FACTS_FILE="$tmp/facts.json"; ROUNDS_FILE="$tmp/rounds.json"
render() { # NAME WORKFLOW_FILE [extra env assignments...] -> $tmp/out-NAME/pr-body.md (inputs: FACTS_FILE, ROUNDS_FILE)
  local name="$1" wf="$2"; shift 2
  mkdir -p "$tmp/out-$name"
  env RELEASE_WORKFLOW="$wf" REPO=balakumardev/orca RUN_URL=https://example.invalid/run/1 PR_TITLE="Sync upstream v9.9.9" "$@" \
    node "$script" --facts "$FACTS_FILE" --raw "$tmp/raw" --out "$tmp/out-$name" \
      --gates "$tmp/gates-2-static/gates.json" --gates "$tmp/gates-2-e2e/gates.json" --agent-rounds "$ROUNDS_FILE" > /dev/null 2>&1
  body="$tmp/out-$name/pr-body.md"
}

# ---- the release sentence --------------------------------------------------------------------------------------------
cat > "$tmp/dispatch-only.yml" <<'YAML'
name: custom-release
# The `push:` trigger that releases on merges into `custom` is added by the owner at the very end; not here.
on:
  workflow_dispatch:
    inputs:
      note:
        description: "push: is only a word in this text"
        type: string
permissions:
  contents: read
YAML
printf 'name: r\non:\n  push:\n    branches: [custom]\n  workflow_dispatch:\njobs: {}\n' > "$tmp/push-custom.yml"
printf 'name: r\non:\n  push:\n  workflow_dispatch:\njobs: {}\n' > "$tmp/push-bare.yml"
printf 'name: r\non: push\njobs: {}\n' > "$tmp/on-string.yml"
printf 'name: r\non: [push, workflow_dispatch]\njobs: {}\n' > "$tmp/on-list.yml"
printf 'name: r\non:\n  push:\n    branches:\n      - main\n      - "release/**"\njobs: {}\n' > "$tmp/push-other-branch.yml"
printf 'name: r\non:\n  push:\n    tags: ["v*"]\njobs: {}\n' > "$tmp/push-tags-only.yml"
printf 'name: r\non:\n  push:\n    branches: ["**", "!custom"]\njobs: {}\n' > "$tmp/push-negated.yml"
printf 'name: r\non:\n  push:\n    branches-ignore: [custom]\njobs: {}\n' > "$tmp/push-ignored.yml"
printf 'name: r\non:\n  pull_request:\n  schedule:\n    - cron: "0 0 * * *"\njobs: {}\n' > "$tmp/no-push.yml"
printf 'name: r\non: [unclosed\n' > "$tmp/broken.yml"
: > "$tmp/empty.yml"

PUBLISHES='Merging this PR publishes a release.'
BY_HAND='Merging this PR does not publish by itself: start the release by hand with `gh workflow run custom-release.yml --repo balakumardev/orca --ref custom`.'
parser=false
if python3 -I -c 'import yaml' >/dev/null 2>&1 || command -v yq >/dev/null 2>&1; then parser=true; fi

release_case() { # NAME FILE EXPECT(yes|no) [base branch]
  local name="$1" wf="$2" want="$3" base="${4:-custom}"
  jq --arg b "$base" '.base_branch = $b' "$tmp/facts.json" > "$tmp/facts-base.json"
  FACTS_FILE="$tmp/facts-base.json" render "$name" "$wf"
  local hits=0
  has "$body" "$PUBLISHES" && hits=$((hits + 1))
  has "$body" "$BY_HAND" && hits=$((hits + 1))
  if [ "$want" = yes ]; then
    # all three places: the top line, the checklist, the closing line
    if [ "$(grep -c -F -- "$PUBLISHES" "$body")" = 2 ] && has "$body" 'After the merge the release workflow publishes a build.' && ! has "$body" 'does not publish by itself'; then ok "$name: publishes (top, checklist and closing line)"; else bad "$name: expected the publishes wording (hits=$hits)"; fi
  else
    if [ "$(grep -c -F -- "$BY_HAND" "$body")" = 2 ] && has "$body" 'After the merge, start the release by hand' && ! has "$body" 'publishes a release' && ! has "$body" 'release workflow publishes a build'; then ok "$name: does not publish by itself, gives the dispatch command (top, checklist and closing line)"; else bad "$name: expected the by-hand wording (hits=$hits)"; fi
  fi
}

if [ "$parser" = true ]; then
  release_case "workflow_dispatch only (today's file)" "$tmp/dispatch-only.yml" no
  release_case "the real custom-release.yml of this checkout" "$here/../../../.github/workflows/custom-release.yml" "$(grep -q -E '^  push:' "$here/../../../.github/workflows/custom-release.yml" 2>/dev/null && echo yes || echo no)"
  release_case "push trigger for custom" "$tmp/push-custom.yml" yes
  release_case "bare push trigger" "$tmp/push-bare.yml" yes
  release_case "on: push (string form)" "$tmp/on-string.yml" yes
  release_case "on: [push, ...] (list form)" "$tmp/on-list.yml" yes
  release_case "push only for other branches" "$tmp/push-other-branch.yml" no
  release_case "push for tags only" "$tmp/push-tags-only.yml" no
  release_case "push for every branch except custom" "$tmp/push-negated.yml" no
  release_case "push with branches-ignore custom" "$tmp/push-ignored.yml" no
  release_case "pull_request and schedule only" "$tmp/no-push.yml" no
  release_case "push for custom, but the PR targets another branch" "$tmp/push-custom.yml" no test/sync-base
  release_case "branches: ['**'] matches a branch with a slash" "$tmp/push-negated.yml" yes feature/x
else
  echo "skip release-trigger cases that need a YAML parser: no python3 with PyYAML and no yq on this machine"
fi

render missing "$tmp/does-not-exist.yml"
if has "$body" 'There is no `custom-release.yml` in this checkout' && ! has "$body" "$PUBLISHES"; then ok "missing release workflow: says nothing is published, does not crash"; else bad "missing release workflow wording"; fi

for f in broken empty; do
  render "$f" "$tmp/$f.yml"
  if [ -s "$body" ] && ! has "$body" "$PUBLISHES" && ! has "$body" 'does not publish by itself' && has "$body" 'Check the `on:` block of `custom-release.yml`'; then ok "$f.yml: unreadable file gets the conservative sentence, no crash"; else bad "$f.yml wording"; fi
done

# No YAML parser on PATH at all (only node): conservative sentence. A stub yq that prints JSON proves the yq route.
mkdir -p "$tmp/bin-node-only" "$tmp/bin-yq"
ln -sf "$(command -v node)" "$tmp/bin-node-only/node"; ln -sf "$(command -v node)" "$tmp/bin-yq/node"
printf '#!/bin/sh\n/bin/cat "$FAKE_YQ_JSON"\n' > "$tmp/bin-yq/yq"; chmod +x "$tmp/bin-yq/yq"
mkdir -p "$tmp/out-noparser"
env PATH="$tmp/bin-node-only" RELEASE_WORKFLOW="$tmp/dispatch-only.yml" REPO=balakumardev/orca "$(command -v node)" "$script" --facts "$tmp/facts.json" --raw "$tmp/raw" --out "$tmp/out-noparser" > /dev/null 2>&1
if has "$tmp/out-noparser/pr-body.md" 'Check the `on:` block of `custom-release.yml`' && ! has "$tmp/out-noparser/pr-body.md" "$PUBLISHES"; then ok "no YAML parser available: conservative sentence"; else bad "no-parser wording"; fi
for want in yes no; do
  mkdir -p "$tmp/out-yq-$want"
  if [ "$want" = yes ]; then printf '{"on":{"push":null,"workflow_dispatch":null}}' > "$tmp/yq.json"; else printf '{"on":{"workflow_dispatch":null}}' > "$tmp/yq.json"; fi
  env PATH="$tmp/bin-yq" FAKE_YQ_JSON="$tmp/yq.json" RELEASE_WORKFLOW="$tmp/dispatch-only.yml" REPO=balakumardev/orca "$(command -v node)" "$script" --facts "$tmp/facts.json" --raw "$tmp/raw" --out "$tmp/out-yq-$want" > /dev/null 2>&1
  if { [ "$want" = yes ] && has "$tmp/out-yq-$want/pr-body.md" "$PUBLISHES"; } || { [ "$want" = no ] && has "$tmp/out-yq-$want/pr-body.md" 'does not publish by itself'; }; then ok "yq route ($want) reads the JSON yq prints (stub yq: the contract, not a real yq)"; else bad "yq route $want"; fi
done

# ---- evidence link, warning prefix, exit reason, repair edits ------------------------------------------------------------
render main "$tmp/dispatch-only.yml"
has "$body" 'artifact `e2e-results-2` of [this run](https://example.invalid/run/1)' && ok "a failed e2e gate links the e2e-results-<round> artifact of the run" || bad "e2e artifact link"
has "$body" 'Unit tests for the directories in scope: The first unit run threw an unhandled error that did not reproduce' && ok "a gate warning is shown under the gate's name" || bad "gate warning text"
has "$body" 'Our lines survive the merge (advisory): `src/old/List.tsx` -> `src/new/List.tsx`: 2 of 7 significant lines we added are missing from the merged file' && ok "the advisory hunk-survival finding is a caveat under its gate's name" || bad "hunk-survival caveat"
hs_line="$({ grep -n -F 'Our lines survive the merge (advisory): ' "$body" || true; } | cut -d: -f1 | sed -n '1p')"
lc_line="$({ grep -n -F 'Near a lint cap: src/big.ts' "$body" || true; } | cut -d: -f1 | sed -n '1p')"
un_line="$({ grep -n -F 'Unit tests for the directories in scope: The first unit run' "$body" || true; } | cut -d: -f1 | sed -n '1p')"
[ -n "$hs_line" ] && [ -n "$lc_line" ] && [ -n "$un_line" ] && [ "$lc_line" -lt "$hs_line" ] && [ "$hs_line" -lt "$un_line" ] && ok "...listed between lint-caps and unit, in the gate order (GATE_ORDER)" || bad "hunk-survival order (lint-caps line '$lc_line', hunk-survival line '$hs_line', unit line '$un_line')"
un_row="$({ grep -n -F '| Unit tests for the directories in scope |' "$body" || true; } | cut -d: -f1 | sed -n '1p')"
mw_row="$({ grep -n -F '| Mobile web bundle (build:mobile-web) |' "$body" || true; } | cut -d: -f1 | sed -n '1p')"
e2_row="$({ grep -n -F '| Playwright e2e specs in scope |' "$body" || true; } | cut -d: -f1 | sed -n '1p')"
[ -n "$un_row" ] && [ -n "$mw_row" ] && [ -n "$e2_row" ] && [ "$un_row" -lt "$mw_row" ] && [ "$mw_row" -lt "$e2_row" ] && ok "the gate table lists the mobile web bundle after the unit tests and before e2e (GATE_ORDER)" || bad "mobile-web row order (unit '$un_row', mobile-web '$mw_row', e2e '$e2_row')"
! has "$body" 'Near a lint cap: The first unit run' && ok "a unit warning is not labelled as a lint-cap warning" || bad "unit warning mislabelled"
has "$body" 'Near a lint cap: src/big.ts' && ok "a lint-cap warning keeps its label" || bad "lint-cap label"
has "$body" '| 2 | repair |' && has "$body" '1: ran out of turns; edits kept; gates decide' && ok "the model table says the round ran out of turns, edits kept, gates decide" || bad "exit column wording"
has "$body" 'Agent round 2 ran out of turns (61/60); its edits were kept and the gates judged the result.' && ok "caveat for a round that ran out of turns" || bad "max-turns caveat"
! has "$body" 'ended with an error or a non-zero exit; see the model block' && ok "no unexplained generic error caveat" || bad "generic error caveat still present"
grep -q -E '^\| 1 \| first \|.*\| 0 \|$' "$body" && ok "a clean round shows just its exit code" || bad "clean round row: $(grep '^| 1 | first' "$body")"
has "$body" 'Repair round(s) edited 2 file(s) that were not conflicted: `src/owned.ts`, `tests/e2e/owned.spec.ts`' && has "$body" '1 of them is a test or spec (`tests/e2e/owned.spec.ts`)' && ok "repair edits are listed and the test edits are called out" || bad "repair-edit caveat"

# The broad repair scope: edits to upstream files no customization owns and new files get their own wording
jq '.repair_edits = ["src/owned.ts", "src/main/runtime/rpc/methods/lazy-rpc-method-groups.ts"] | .repair_upstream_edits = ["src/main/runtime/rpc/methods/lazy-rpc-method-groups.ts"] | .repair_new_files = ["src/main/folder-search/folder-search-rpc-group.ts"]' \
  "$tmp/facts.json" > "$tmp/facts-broad.json"
FACTS_FILE="$tmp/facts-broad.json" render broad "$tmp/dispatch-only.yml"
has "$body" '1 of them is a file of upstream'"'"'s release that no customization of ours owns (`src/main/runtime/rpc/methods/lazy-rpc-method-groups.ts`)' \
  && ok "an edit to an upstream file no customization owns is called out in the repair-edit caveat" || bad "upstream-edit wording: $(grep -F 'Repair round(s) edited' "$body" | cut -c1-400)"
has "$body" 'Repair round(s) added 1 new file(s) under src/: `src/main/folder-search/folder-search-rpc-group.ts`' && has "$body" 'read each one in full' \
  && ok "a new file a repair round added gets its own caveat" || bad "new-file caveat: $(grep -F 'added 1 new' "$body" | cut -c1-300)"
FACTS_FILE="$tmp/facts.json" render notbroad "$tmp/dispatch-only.yml"
! has "$body" 'no customization of ours owns' && ! has "$body" 'new file(s) under src/' \
  && ok "without such edits the caveats do not mention them" || bad "broad wording leaked into a plain repair"

# a round that hit the wall clock, one that crashed, one that wrote nothing readable
jq '[.[0], (.[1] | .stop = "" | .exit_code = 124), {"round":3,"mode":"repair","model":"m","tier":"pro","max_turns":80,"exit_code":2,"wall_s":5,"key_leaks":0,"turns":1,"stop":"error_during_execution","is_error":true,"output_parsed":true,"input_tokens":1,"output_tokens":1,"estimated_cost_usd":0.1,"report":""}]' "$tmp/rounds.json" > "$tmp/rounds2.json"
ROUNDS_FILE="$tmp/rounds2.json" render exits "$tmp/dispatch-only.yml"
has "$body" '124: hit the wall-clock limit; edits kept; gates decide' && has "$body" '2: ended with an error (exit 2, error_during_execution); edits kept; gates decide' && ok "wall-clock and other error exits are explained too" || bad "other exit reasons"

# a round the model API turned away (no balance) says so, and is not left as a bare error
jq '[.[0], (.[1] | .stop = "success" | .exit_code = 1 | .turns = 1 | .api_status = 402)]' "$tmp/rounds.json" > "$tmp/rounds3.json"
ROUNDS_FILE="$tmp/rounds3.json" render refused "$tmp/dispatch-only.yml"
has "$body" '1: ended: the model API refused the call (HTTP 402); any edit made before that is kept' && has "$body" 'Agent round 2 ended: the model API refused the call (HTTP 402)' && ok "a refused round is worded as such in the table and the caveats" || bad "refused wording: $(grep -E '^\| 2 \|' "$body")"

# the cost of the model rounds: cached tokens shown, and the basis of the estimate named
jq '[(.[0] | .model = "deepseek-v4.1-flash" | .cached_tokens = 90 | .price_in = 0.12 | .price_cached = 0.0024 | .price_out = 0.48 | .price_source = "table")]' "$tmp/rounds.json" > "$tmp/rounds4.json"
ROUNDS_FILE="$tmp/rounds4.json" render priced "$tmp/dispatch-only.yml"
has "$body" '| 100 (90 cached) / 10 |' && ok "the table shows how many prompt tokens were cached" || bad "cached column: $(grep -E '^\| 1 \|' "$body")"
has "$body" "per-million-token prices of the built-in price table (deepseek-v4.1-flash: \$0.12 in / \$0.0024 cached / \$0.48 out), cached input at the cached rate. The exact bill is in the OCGO account." && ok "the total names its prices and where they came from" || bad "cost basis: $(grep 'Estimated total' "$body")"
! has "$body" 'upper bound' && ok "no 'upper bound' claim is left" || bad "upper bound still there"
ROUNDS_FILE="$tmp/rounds.json" render unpriced "$tmp/dispatch-only.yml"
has "$body" 'Estimated total: $0.800.' && ok "facts from before the prices were recorded still render, with the total alone" || bad "old facts: $(grep 'Estimated total' "$body")"

# a modify/delete conflict shows what the agent decided
has "$body" '| `src/gone.ts` | deleted-by-them | 0 | agent (deleted the file) |' && ok "the conflict table says the agent deleted the file" || bad "decision column: $(grep 'src/gone.ts' "$body")"

# a round the script skipped because only conflicts that need a human were left
jq '[.[0], {"round":2,"mode":"repair","model":"m","tier":"flash","max_turns":0,"exit_code":0,"wall_s":0,"key_leaks":0,"turns":0,"stop":"","skipped":true,"is_error":true,"output_parsed":false,"input_tokens":0,"output_tokens":0,"estimated_cost_usd":0,"report":""}]' "$tmp/rounds.json" > "$tmp/rounds3.json"
ROUNDS_FILE="$tmp/rounds3.json" render skipped "$tmp/dispatch-only.yml"
has "$body" '0: skipped; no file was left that a model may resolve' && ok "a skipped round says so instead of 'no readable output'" || bad "skipped round wording: $(grep '^| 2 | repair' "$body")"

# the agent-resolved label means the published candidate carries a model round that ran (its facts' own agent.rounds); round 0 also
# records marker-free conflicts it left as git placed them as `agent` (v1.4.274, PR #75: every agent job crashed and the scripts' merge
# was still labelled agent-resolved)
jq --slurpfile r "$tmp/rounds.json" '.agent = {rounds: $r[0]}' "$tmp/facts.json" > "$tmp/facts-rounds.json"
FACTS_FILE="$tmp/facts-rounds.json" render labelled "$tmp/dispatch-only.yml"
jq -e '.labels | index("agent-resolved")' "$tmp/out-labelled/pr-meta.json" > /dev/null && ok "a candidate with agent round records is labelled agent-resolved" || bad "label with rounds: $(jq -c .labels "$tmp/out-labelled/pr-meta.json")"
printf '[]\n' > "$tmp/no-rounds.json"
ROUNDS_FILE="$tmp/no-rounds.json" render unlabelled "$tmp/dispatch-only.yml"
jq -e '(.labels | index("agent-resolved")) == null' "$tmp/out-unlabelled/pr-meta.json" > /dev/null && ok "no agent round record (round 0's 'agent' entries alone): not labelled agent-resolved" || bad "label without rounds: $(jq -c .labels "$tmp/out-unlabelled/pr-meta.json")"
! has "$body" 'none of their edits is in this PR' && ok "no model round anywhere: no 'not in this PR' caveat" || bad "no rounds caveat"

# ---- a merge that needed no model, then a red gate: round 2 repaired round 0 (custom-sync.yml, agent2's fourth case) --------------------
# The chosen candidate is round 2: round 0's facts (clean, no conflicts) plus round 2's own record and the files it edited.
jq -n '{schema: 1, tag: "v9.9.9", old_base_tag: "v9.9.8", base_branch: "custom", tag_is_release: true, is_test: false, outcome: "clean",
  unresolved: false, unresolved_files: [], upstream_sha: "1111111111111111111111111111111111111111", base_sha: "2222222222222222222222222222222222222222",
  merge_sha: "3333333333333333333333333333333333333333", link_sha: "4444444444444444444444444444444444444444", upstream_commits: 3, our_files_count: 2,
  conflicts: [], caveats: [], scripted: {upstream_ci_removed: 0, our_wins_restored: []}, drift: []}' > "$tmp/facts-clean.json"
jq '.repair_edits = ["src/owned.ts"] | .agent = {rounds: [{round: 2, mode: "repair", model: "m-flash", tier: "flash", exit_code: 0, wall_s: 90, key_leaks: 0, turns: 20, stop: "success", is_error: false, output_parsed: true, input_tokens: 50, output_tokens: 5, estimated_cost_usd: 0.05, report: "fixed the import"}]}' \
  "$tmp/facts-clean.json" > "$tmp/facts-repaired.json"
jq '.agent.rounds' "$tmp/facts-repaired.json" > "$tmp/rounds-repaired.json"
FACTS_FILE="$tmp/facts-repaired.json" ROUNDS_FILE="$tmp/rounds-repaired.json" render repaired "$tmp/dispatch-only.yml"
has "$body" 'without a single conflict. Then gates failed and a cloud model repaired the merge (round 2): treat the files it edited (listed in the caveats) as unreviewed code.' \
  && ok "a clean merge a model repaired: the summary says the model changed it after the merge" || bad "repaired summary: $(grep -F 'Clean merge' "$body")"
has "$body" '_Clean merge: git made every merge decision, so there is no resolution diff. The model'"'"'s repair edits are not in it: the caveats list them' \
  && ! has "$body" 'git made every decision,' && ok "...and the diff section no longer says git made every decision" || bad "repaired diff section: $(grep -F '_Clean merge' "$body")"
has "$body" 'Repair round(s) edited 1 file(s) that were not conflicted: `src/owned.ts`' && has "$body" '- [ ] Read the files the repair round(s) edited (listed in the caveats) in full.' \
  && ok "...the edited files are a caveat and a checklist item" || bad "repaired caveat/checklist"
jq -e '.labels | index("agent-resolved")' "$tmp/out-repaired/pr-meta.json" > /dev/null && ok "...and it is labelled agent-resolved" || bad "repaired label: $(jq -c .labels "$tmp/out-repaired/pr-meta.json")"
# The repairs lost (more failed gates than round 0): round 0 is published, the union of the records still lists rounds 2 and 3.
jq '. + [{round: 3, mode: "repair", model: "m-pro", tier: "pro", exit_code: 0, wall_s: 300, key_leaks: 0, turns: 40, stop: "success", is_error: false, output_parsed: true, input_tokens: 90, output_tokens: 9, estimated_cost_usd: 0.9, report: "tried"}]' \
  "$tmp/rounds-repaired.json" > "$tmp/rounds-lost.json"
FACTS_FILE="$tmp/facts-clean.json" ROUNDS_FILE="$tmp/rounds-lost.json" render round0 "$tmp/dispatch-only.yml"
jq -e '(.labels | index("agent-resolved")) == null' "$tmp/out-round0/pr-meta.json" > /dev/null && ok "round 0 published after model rounds lost: not labelled agent-resolved" || bad "round 0 label: $(jq -c .labels "$tmp/out-round0/pr-meta.json")"
has "$body" 'Model round(s) 2, 3 ran in this sync, but none of their edits is in this PR: the candidate it carries was made without a model' \
  && ok "...a caveat says none of the model rounds' edits is in it" || bad "round 0 caveat"
! has "$body" 'cloud model repaired the merge' && has "$body" '_Clean merge: git made every merge decision, so there is no resolution diff._' \
  && ok "...and the summary and diff section stay those of a clean merge" || bad "round 0 summary: $(grep -F 'Clean merge' "$body")"
jq -e '.draft == true and (.title | startswith("[gates failed] "))' "$tmp/out-round0/pr-meta.json" > /dev/null && ok "...a red candidate stays a [gates failed] draft, as before" || bad "round 0 draft: $(cat "$tmp/out-round0/pr-meta.json")"

# ---- the stop check: one honest line, and a caveat when it never ran or failed ----------------------------------------------------------
# The record carries only numbers and fixed words (agent-round.sh normalises what the sandbox user wrote); the PR body adds nothing it cannot say.
jq '[.[] | .stop_hook = {installed: true, blocks: 2, calls: 3, spent_s: 40, outcome: "green", groups: ["conflict-markers", "typecheck"]}]' "$tmp/rounds-repaired.json" > "$tmp/rounds-stop-green.json"
FACTS_FILE="$tmp/facts-repaired.json" ROUNDS_FILE="$tmp/rounds-stop-green.json" render stopgreen "$tmp/dispatch-only.yml"
has "$body" 'Stop check (a script, not the model; the gates still decide): round 2: 2 block(s) (conflict-markers, typecheck), every check was green at the last stop attempt.' \
  && ok "the stop check line says how often it refused, why, and that the gates still decide" || bad "stop check line: $(grep -F 'Stop check' "$body")"
! has "$body" 'the stop check never ran' && ! has "$body" 'the stop check failed' && ok "...and a green end raises no caveat" || bad "stop check caveat on green"
jq '[.[] | .stop_hook = {installed: true, blocks: 6, calls: 7, spent_s: 900, outcome: "block-cap", groups: ["typecheck"]}]' "$tmp/rounds-repaired.json" > "$tmp/rounds-stop-cap.json"
FACTS_FILE="$tmp/facts-repaired.json" ROUNDS_FILE="$tmp/rounds-stop-cap.json" render stopcap "$tmp/dispatch-only.yml"
has "$body" 'round 2: 6 block(s) (typecheck), gave up at its block limit, so a check may still have been red.' \
  && ok "a block cap is reported as a give-up, not as green" || bad "block-cap line: $(grep -F 'Stop check' "$body")"
jq '[.[] | .stop_hook = {installed: true, blocks: 0, calls: 0, spent_s: 0, outcome: "never-ran", groups: []}]' "$tmp/rounds-repaired.json" > "$tmp/rounds-stop-never.json"
FACTS_FILE="$tmp/facts-repaired.json" ROUNDS_FILE="$tmp/rounds-stop-never.json" render stopnever "$tmp/dispatch-only.yml"
has "$body" 'Agent round 2: the stop check never ran, so the round ended when the model said it was done.' && has "$body" 'round 2: 0 block(s), the CLI never ran it.' \
  && ok "an installed stop check the CLI never ran is a caveat" || bad "never-ran: $(grep -F 'stop check' "$body")"
jq '[.[] | .stop_hook = {installed: true, blocks: 1, calls: 2, spent_s: 3, outcome: "hook-error", groups: ["lint-caps"]}]' "$tmp/rounds-repaired.json" > "$tmp/rounds-stop-err.json"
FACTS_FILE="$tmp/facts-repaired.json" ROUNDS_FILE="$tmp/rounds-stop-err.json" render stoperr "$tmp/dispatch-only.yml"
has "$body" 'Agent round 2: the stop check failed, so the round ended when the model said it was done.' && ok "a stop check that failed (fail open) is a caveat" || bad "hook-error caveat: $(grep -F 'stop check' "$body")"
jq '[.[] | .stop_hook = {installed: false, why: "a managed settings file already exists"}]' "$tmp/rounds-repaired.json" > "$tmp/rounds-stop-off.json"
FACTS_FILE="$tmp/facts-repaired.json" ROUNDS_FILE="$tmp/rounds-stop-off.json" render stopoff "$tmp/dispatch-only.yml"
! has "$body" 'Stop check (' && ! has "$body" 'the stop check' && ok "no stop check installed: no line and no caveat (a round without it is what the PR was before)" || bad "not installed: $(grep -F -i 'stop check' "$body")"
jq '[.[] | .stop_hook = {installed: true, blocks: 1, calls: 2, spent_s: 3, outcome: "::error::x", groups: ["::set-output name=a::b", "typecheck"]}]' "$tmp/rounds-repaired.json" > "$tmp/rounds-stop-hostile.json"
FACTS_FILE="$tmp/facts-repaired.json" ROUNDS_FILE="$tmp/rounds-stop-hostile.json" render stophostile "$tmp/dispatch-only.yml"
has "$body" 'ended for a reason this report does not know' && ! has "$body" '::error::x' && ! has "$body" 'set-output' && ok "an unknown outcome and a malformed group name are not echoed into the PR body" || bad "hostile record: $(grep -F 'Stop check' "$body")"

# ---- a round the clock cut off, one the watchdog stopped, one it restarted; the Playwright wrapper line ---------------------------------------
# A round cut off before the CLI printed its final record has a partial record rebuilt from the transcript: the table marks the figures as a lower
# bound and says where the output stopped, instead of "0 turns $0.000".
jq '[.[0], (.[1] | .stop = "subtype-partial" | .exit_code = 124 | .partial = true | .turns = 2 | .quiet_s = 3500 | .last_event_s = 40 | .estimated_cost_usd = 0.012 | .input_tokens = 2200 | .output_tokens = 80)]' "$tmp/rounds.json" > "$tmp/rounds-cut.json"
ROUNDS_FILE="$tmp/rounds-cut.json" render cut "$tmp/dispatch-only.yml"
has "$body" '124: hit the wall-clock limit after the last output at 40s of the run, silent for the final 3500s; edits kept; gates decide' \
  && ok "a cut-off round says when its output stopped and for how long it was silent" || bad "cut-off wording: $(grep -F 'wall-clock' "$body" | cut -c1-300)"
has "$body" '| ≥2/60 | ≥2200 / ≥80 | ≥$0.012 |' && has "$body" 'A figure marked ≥ is a lower bound' && ok "...its figures are marked as a lower bound, with a footnote" || bad "lower bound marks: $(grep -F '| 2 |' "$body" | cut -c1-300)"
jq '[.[0], (.[1] | .stop = "" | .exit_code = 124)]' "$tmp/rounds.json" > "$tmp/rounds-cut2.json"
ROUNDS_FILE="$tmp/rounds-cut2.json" render cut2 "$tmp/dispatch-only.yml"
has "$body" '124: hit the wall-clock limit; edits kept; gates decide' && ! has "$body" 'is a lower bound' && ok "a clock exit with no transcript keeps the old wording and no footnote" || bad "plain clock exit"
jq '[.[0], (.[1] | .stop = "" | .exit_code = 125 | .stalled = true | .restarted = false | .quiet_s = 905 | .stall_quiet_s = 905 | .partial = true | .turns = 3)]' "$tmp/rounds.json" > "$tmp/rounds-stall.json"
ROUNDS_FILE="$tmp/rounds-stall.json" render stall "$tmp/dispatch-only.yml"
has "$body" '125: stalled: no output for 905s, stopped by the watchdog (too little wall clock was left to restart); edits kept; gates decide' && has "$body" 'Agent round 2 stalled: no output for 905s' \
  && ok "a round the watchdog stopped is worded as a stall, in the table and the caveats" || bad "stall wording: $(grep -F 'stalled' "$body" | cut -c1-300)"
jq '[.[0], (.[1] | .stop = "" | .exit_code = 125 | .stalled = true | .restarted = true | .quiet_s = 910 | .stall_quiet_s = 905)]' "$tmp/rounds.json" > "$tmp/rounds-stall2.json"
ROUNDS_FILE="$tmp/rounds-stall2.json" render stall2 "$tmp/dispatch-only.yml"
has "$body" 'stopped by the watchdog (a restarted attempt stalled again)' && ok "a stall after a restart says so" || bad "second stall wording"
jq '[.[0], (.[1] | .stop = "success" | .exit_code = 0 | .is_error = false | .stalled = true | .restarted = true | .stall_quiet_s = 901)]' "$tmp/rounds.json" > "$tmp/rounds-restart.json"
ROUNDS_FILE="$tmp/rounds-restart.json" render restart "$tmp/dispatch-only.yml"
has "$body" 'Agent round 2 went silent for 901s once; the watchdog stopped it and a fresh attempt carried on from its edits in the same round.' && has "$body" '| 0 |' \
  && ok "a round that stalled once and finished after a restart is a normal exit with a caveat" || bad "restart caveat: $(grep -F 'went silent' "$body" | cut -c1-300)"
jq '[.[0], (.[1] | .stop = "" | .exit_code = 125 | .quiet_s = "<b>x</b>" | .stall_quiet_s = "::error::y" | .restarted = "yes")]' "$tmp/rounds.json" > "$tmp/rounds-hostile-stall.json"
ROUNDS_FILE="$tmp/rounds-hostile-stall.json" render hstall "$tmp/dispatch-only.yml"
has "$body" '125: stalled: no output for 0s, stopped by the watchdog (too little wall clock was left to restart)' && ! has "$body" '<b>' && ! has "$body" '::error::y' && ok "a hostile stall record is reduced to numbers" || bad "hostile stall: $(grep -F 'stalled' "$body" | cut -c1-300)"
jq '[.[] | .e2e = {installed: true, warm: "ok", runs: 3, last: "RED"}]' "$tmp/rounds-repaired.json" > "$tmp/rounds-e2e.json"
FACTS_FILE="$tmp/facts-repaired.json" ROUNDS_FILE="$tmp/rounds-e2e.json" render e2e "$tmp/dispatch-only.yml"
has "$body" 'Playwright runs by the model (`agent-e2e`: Linux under Xvfb, a proxy for the macOS check that decides): round 2: 3 run(s), last RED.' && ok "the model's Playwright runs are one honest line" || bad "e2e line: $(grep -F 'Playwright runs' "$body" | cut -c1-300)"
jq '[.[] | .e2e = {installed: true, warm: "ok", runs: "<i>", last: "::error::z"}]' "$tmp/rounds-repaired.json" > "$tmp/rounds-e2e-hostile.json"
FACTS_FILE="$tmp/facts-repaired.json" ROUNDS_FILE="$tmp/rounds-e2e-hostile.json" render e2eh "$tmp/dispatch-only.yml"
has "$body" 'round 2: 0 run(s).' && ! has "$body" '<i>' && ! has "$body" '::error::z' && ok "a hostile wrapper record is not echoed" || bad "hostile e2e: $(grep -F 'Playwright runs' "$body" | cut -c1-300)"
jq '[.[] | .e2e = {installed: false, why: "xvfb-run is not installed"}]' "$tmp/rounds-repaired.json" > "$tmp/rounds-e2e-off.json"
FACTS_FILE="$tmp/facts-repaired.json" ROUNDS_FILE="$tmp/rounds-e2e-off.json" render e2eoff "$tmp/dispatch-only.yml"
! has "$body" 'Playwright runs by the model' && ok "no wrapper in the sandbox: no line" || bad "e2e line without wrapper"
jq '[.[] | .stop_hook = {installed: true, blocks: 2, calls: 3, spent_s: 40, outcome: "green", groups: ["typecheck", "e2e"]}]' "$tmp/rounds-repaired.json" > "$tmp/rounds-stop-e2e.json"
FACTS_FILE="$tmp/facts-repaired.json" ROUNDS_FILE="$tmp/rounds-stop-e2e.json" render stope2e "$tmp/dispatch-only.yml"
has "$body" 'round 2: 2 block(s) (typecheck, e2e)' && ok "the stop check's Playwright group is named" || bad "e2e group: $(grep -F 'Stop check' "$body" | cut -c1-300)"

# ---- the chosen round's gate JOB result (GATES_RESULT/GATES_FAILED): a gate job that never finished green is not green ----
cat > "$tmp/gates-green.json" <<'JSON'
{"schema":1,"mode":"sync","gates":[{"id":"e2e","name":"Playwright e2e specs in scope","status":"pass","exit_code":0,"seconds":1,"note":"","warnings":[],"output_tail":""}]}
JSON
render_green() { # NAME ENV_ASSIGNMENTS...  -> writes $tmp/out-<name>/ (one green gates.json, no agent rounds)
  local name="$1"; shift
  mkdir -p "$tmp/out-$name"
  env RELEASE_WORKFLOW="$tmp/dispatch-only.yml" REPO=balakumardev/orca RUN_URL=https://example.invalid/run/1 PR_TITLE="Sync upstream v9.9.9" "$@" \
    node "$script" --facts "$tmp/facts.json" --raw "$tmp/raw" --out "$tmp/out-$name" \
      --gates "$tmp/gates-green.json" --agent-rounds "$tmp/no-rounds.json" > /dev/null 2>&1
  body="$tmp/out-$name/pr-body.md"
}
render_green gateold
jq -e '.draft == false and .title == "Sync upstream v9.9.9" and .gates_status == "success"' "$tmp/out-gateold/pr-meta.json" > /dev/null \
  && ! has "$body" 'did not finish green' && ok "gate job env missing: a green gates.json is still a ready PR (old behaviour)" || bad "old gate behaviour: $(cat "$tmp/out-gateold/pr-meta.json")"
render_green gateok ROUND=2 GATES_RESULT="2=success" GATES_FAILED="2=0"
jq -e '.draft == false and .title == "Sync upstream v9.9.9" and .gates_status == "success"' "$tmp/out-gateok/pr-meta.json" > /dev/null \
  && ! has "$body" 'did not finish green' && ok "ROUND=2 with job result success and failed=0: unchanged ready PR" || bad "green gate job: $(cat "$tmp/out-gateok/pr-meta.json")"
render_green gatecancel ROUND=2 GATES_RESULT="0=skipped 2=cancelled" GATES_FAILED="0= 2=0"
jq -e '.draft == true and (.title | startswith("[gates failed] ")) and .gates_status == "failure"' "$tmp/out-gatecancel/pr-meta.json" > /dev/null \
  && has "$body" "The gates of round 2 did not finish green: job result 'cancelled', failed gates '0'" \
  && has "$body" "The gates job of round 2 did not finish green" \
  && ok "a cancelled gate job with 0 failed gates in gates.json is a [gates failed] draft with a caveat" || bad "cancelled gate: $(cat "$tmp/out-gatecancel/pr-meta.json") caveat=[$(grep -F 'did not finish' "$body" | cut -c1-200)]"
render_green gatefail1 ROUND=2 GATES_RESULT="2=success" GATES_FAILED="2=1"
jq -e '.draft == true and (.title | startswith("[gates failed] ")) and .gates_status == "failure"' "$tmp/out-gatefail1/pr-meta.json" > /dev/null \
  && has "$body" "job result 'success', failed gates '1'" && ok "a job that succeeded but reported failed=1 (gate job crashed) is a draft" || bad "failed=1 gate: $(cat "$tmp/out-gatefail1/pr-meta.json")"
render_green gateempty ROUND=2 GATES_RESULT="2=success" GATES_FAILED="2="
jq -e '.draft == true and .gates_status == "failure"' "$tmp/out-gateempty/pr-meta.json" > /dev/null \
  && has "$body" "failed gates 'none'" && ok "a successful job with no failed count is not green either" || bad "empty failed count: $(cat "$tmp/out-gateempty/pr-meta.json")"

exit "$([ "$fails" -eq 0 ] && echo 0 || echo 1)"
