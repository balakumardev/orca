#!/usr/bin/env bash
# Test for pick-round.sh (which candidate the PR publishes) and pick-repair-base.sh (what round 3 starts from), on made-up
# downloaded artifacts. Run: bash custom/scripts/test/test-pick-round.sh      (needs jq; no git, no network)
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
scripts="$(cd "$here/.." && pwd)"
command -v jq >/dev/null 2>&1 || { echo "missing tool: jq"; exit 2; }
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
unset GITHUB_OUTPUT

fails=0
ok() { printf 'ok   %s\n' "$1"; }
bad() { printf 'FAIL %s\n' "$1"; fails=$((fails + 1)); }

# mk DIR N unresolved(true|false) FAILED_GATES(number | none = gates never reported) [leak] [no-bundle] [FILES_STILL_UNRESOLVED, default 1]
mk() {
  local all="$1" n="$2" unresolved="$3" failed="$4" leak="${5:-false}" bundle="${6:-yes}" left="${7:-1}" d i gates='[]'
  d="$all/round-$n"; mkdir -p "$d"
  jq -n --argjson u "$unresolved" --argjson l "$leak" --argjson n "$n" --argjson left "$left" \
    '{unresolved: $u, key_leak: $l, unresolved_files: (if $u then [range($left) | "src/f\(.).ts"] else [] end), agent: {rounds: [{round: $n}]}}' > "$d/sync-facts.json"
  [ "$bundle" = no ] || printf 'bundle\n' > "$d/merge.bundle"
  if [ "$failed" != none ]; then
    mkdir -p "$all/gates-$n-static" "$all/gates-$n-e2e"
    for ((i = 0; i < failed; i++)); do gates="$(jq -c --argjson i "$i" '. + [{id: ("g" + ($i | tostring)), status: "fail"}]' <<<"$gates")"; done
    gates="$(jq -c '. + [{id: "ok", status: "pass"}]' <<<"$gates")"
    jq -n --argjson g "$gates" '{gates: $g}' > "$all/gates-$n-static/gates.json"
    jq -n '{gates: [{id: "e2e", status: "pass"}]}' > "$all/gates-$n-e2e/gates.json"
  fi
}

out() { grep -E "^OUTPUT $2=" <<<"$1" | head -n 1 | cut -d= -f2-; } # OUTPUT-TEXT KEY

base_case() { # NAME ALL_DIR WANT_MODE WANT_PREV_ROUND [WANT_PREV_GATES_ROUND, default: same as the round]
  local name="$1" all="$2" text gates_want="${5-$4}"
  text="$(bash "$scripts/pick-repair-base.sh" "$all" 2>/dev/null)"
  if [ "$(out "$text" mode)" = "$3" ] && [ "$(out "$text" prev_round)" = "$4" ] && [ "$(out "$text" prev_gates_round)" = "$gates_want" ]; then ok "round 3 base: $name -> $3 $4 (gates of round [$gates_want])"
  else bad "round 3 base: $name: got mode=[$(out "$text" mode)] prev_round=[$(out "$text" prev_round)] prev_gates_round=[$(out "$text" prev_gates_round)], want $3 [$4] [$gates_want]"; fi
}

pick_case() { # NAME ALL_DIR WANT_ROUND
  local name="$1" all="$2" text
  text="$(bash "$scripts/pick-round.sh" "$all" 2>/dev/null)"
  if [ "$(out "$text" round)" = "$3" ]; then ok "published candidate: $name -> round $3"; else bad "published candidate: $name: got round [$(out "$text" round)], want $3"; fi
}

# ---- what round 3 starts from ---------------------------------------------------------------------------------------
a="$tmp/a"; mk "$a" 1 false 2; mk "$a" 2 false 1
base_case "round 2 has fewer failed gates" "$a" repair 2
a="$tmp/b"; mk "$a" 1 false 1; mk "$a" 2 false 3
base_case "round 2 made it worse: repair round 1" "$a" repair 1
a="$tmp/c"; mk "$a" 1 false 1; mk "$a" 2 false 1
base_case "a tie goes to the later round" "$a" repair 2
a="$tmp/d"; mk "$a" 1 true none
base_case "round 1 left conflict markers, no round 2: continue round 1 (it has no gate results)" "$a" repair 1 ""
a="$tmp/e"; mk "$a" 1 false 2; mk "$a" 2 false 5 false no
base_case "round 2 crashed before it wrote a bundle: repair round 1" "$a" repair 1
a="$tmp/f"; mk "$a" 1 false none
base_case "a resolved round whose gates never reported is not a base: retry" "$a" retry 1 ""
a="$tmp/g"; mk "$a" 1 false 3; mk "$a" 2 false 0 true
base_case "a round with a key leak is never a base" "$a" repair 1
a="$tmp/h"; mk "$a" 1 true none; mk "$a" 2 true none
base_case "every round unresolved by the same number of files: continue the later round" "$a" repair 2 ""
a="$tmp/i"; mkdir -p "$a"
base_case "nothing downloaded: retry with no previous round" "$a" retry ""
a="$tmp/j"; mk "$a" 1 false 0
base_case "a round with every gate green is a valid base" "$a" repair 1
a="$tmp/k"; mk "$a" 1 true none; mk "$a" 2 false 4
base_case "round 1 unresolved but round 2 resolved: repair round 2" "$a" repair 2
# v1.4.261: round 1 ran out of turns with 9 files unresolved (3 of them need a human); the old pipeline restarted from the merge and the stronger model
# left 14. A round that got further must be continued, not thrown away.
a="$tmp/l"; mk "$a" 1 true none false yes 9; mk "$a" 2 true none false yes 14
base_case "round 2 got less far: continue round 1 (fewer files unresolved)" "$a" repair 1 ""
a="$tmp/m"; mk "$a" 1 true none false yes 9; mk "$a" 2 true none false yes 4
base_case "round 2 got further: continue round 2" "$a" repair 2 ""
a="$tmp/n"; mk "$a" 1 false 3; mk "$a" 2 true none false yes 1
base_case "a resolved candidate with failing gates beats a nearly resolved one" "$a" repair 1
a="$tmp/o"; mk "$a" 1 true none true yes 2
base_case "a partly resolved round whose output leaked the key is never continued: retry" "$a" retry 1 ""
a="$tmp/q"; mk "$a" 1 true none true yes 2; mk "$a" 2 true none false yes 20
base_case "a clean candidate with many files unresolved beats a leaked one" "$a" repair 2 ""
# Agent jobs that crashed (v1.4.274: round 1 lost its runner) upload nothing; with an earlier failure the upload could hold prepare's
# facts without a bundle. Either way the round is no base.
a="$tmp/r1"; mkdir -p "$a"; mk "$a" 2 false 3
base_case "round 1 crashed (no artifact), round 2 retried and failed 3 gates: repair round 2" "$a" repair 2
a="$tmp/r2"; mk "$a" 1 true none false no; mk "$a" 2 true none false yes 4
base_case "round 1 crashed with facts but no bundle, round 2 retried and left 4 files: continue round 2" "$a" repair 2 ""
a="$tmp/r3"; mk "$a" 1 true none false no
base_case "round 1 left only facts and round 2 crashed with nothing: retry from the merge with no previous round" "$a" retry ""
a="$tmp/r4"; mk "$a" 1 false 2
base_case "round 1 resolved with 2 failed gates, round 2 crashed (no artifact): repair round 1" "$a" repair 1
# A merge that needed no model (round 0 resolved, gates0 red): round 2 repaired round 0 (custom-sync.yml, agent2's fourth case) and round 1
# never ran. Round 0 is a base only as a resolved merge whose gates reported; in a conflict sync it is the scripts' merge with its markers
# and no gates, and must change nothing there.
a="$tmp/z1"; mk "$a" 0 false 2
base_case "clean merge, round 2 crashed (no artifact): repair round 0 with its own gates" "$a" repair 0
a="$tmp/z2"; mk "$a" 0 false 2; mk "$a" 2 false 1
base_case "clean merge, round 2 has fewer failed gates: repair round 2" "$a" repair 2
a="$tmp/z3"; mk "$a" 0 false 1; mk "$a" 2 false 3
base_case "clean merge, round 2 made it worse: repair round 0" "$a" repair 0
a="$tmp/z4"; mk "$a" 0 false 2; mk "$a" 2 false 2
base_case "clean merge, a tie between round 0 and round 2 goes to round 2" "$a" repair 2
a="$tmp/z5"; mk "$a" 0 false 2; mk "$a" 2 false none
base_case "clean merge, round 2's gates never reported: repair round 0" "$a" repair 0
outcome_of() { jq --arg o "$3" '.outcome = $o' "$1/round-$2/sync-facts.json" > "$1/o.tmp" && mv "$1/o.tmp" "$1/round-$2/sync-facts.json"; } # ALL N OUTCOME
a="$tmp/z6"; mk "$a" 0 false none; outcome_of "$a" 0 conflicts
base_case "conflict sync, round 0 'resolved' (marker-free conflicts kept) without gates is no base and not the 'latest' attempt: retry with no previous round" "$a" retry ""
a="$tmp/z6b"; mk "$a" 0 false none; outcome_of "$a" 0 clean
if text="$(bash "$scripts/pick-repair-base.sh" "$a" 2>&1)"; then bad "clean merge with nothing to repair: pick-repair-base.sh should fail, got [$text]"
elif grep -q -F 'nothing for round 3 to do' <<<"$text" && ! grep -q '^OUTPUT mode=' <<<"$text"; then ok "clean merge and no round left gate results: fail with the reason instead of a retry that has nothing to resolve"
else bad "clean merge with nothing to repair: [$text]"; fi
a="$tmp/z6c"; mk "$a" 0 false 2; outcome_of "$a" 0 scripted
base_case "scripted merge (every conflict settled by script) with red gates: repair round 0" "$a" repair 0
a="$tmp/z7"; mk "$a" 0 true none false yes 5
base_case "conflict sync, rounds 1 and 2 crashed: round 0 (markers) is not continued, retry with no previous round (unchanged)" "$a" retry ""
a="$tmp/z8"; mk "$a" 0 true none false yes 5; mk "$a" 1 false 2
base_case "conflict sync: round 0 (markers) is ignored, repair round 1 (unchanged)" "$a" repair 1
a="$tmp/z9"; mk "$a" 0 true none false yes 5; mk "$a" 1 true none false yes 9
base_case "conflict sync: round 1 left more files than round 0 had, still continue round 1 (unchanged)" "$a" repair 1 ""

# ---- what the PR publishes: unchanged by the refactor ------------------------------------------------------------------
a="$tmp/p1"; mk "$a" 0 true none; mk "$a" 1 false 2; mk "$a" 2 false 1; mk "$a" 3 false 1
pick_case "tie between round 2 and 3 goes to the later round" "$a" 3
a="$tmp/p2"; mk "$a" 0 true none; mk "$a" 1 false 2; mk "$a" 2 false 1; mk "$a" 3 false 0 true
pick_case "a leaked round 3 loses to a clean round 2" "$a" 2
a="$tmp/p3"; mk "$a" 0 true none; mk "$a" 1 true none
pick_case "only unresolved candidates, equally far: the later one" "$a" 1
# The v1.4.261 incident: round 1 left 9 files unresolved, round 3 left 14, and the later round was published.
a="$tmp/p7"; mk "$a" 0 true none false yes 31; mk "$a" 1 true none false yes 9; mk "$a" 3 true none false yes 14
pick_case "unresolved candidates: the one with the fewest files unresolved, not the latest" "$a" 1
a="$tmp/p8"; mk "$a" 0 true none false yes 31; mk "$a" 1 true none false yes 9; mk "$a" 2 true none false yes 9
pick_case "unresolved candidates tied on files left: the later round" "$a" 2
a="$tmp/p9"; mk "$a" 0 true none false yes 3; mk "$a" 1 true none true yes 1
pick_case "an unresolved candidate with a key leak loses to any other unresolved one" "$a" 0
a="$tmp/p4"; mk "$a" 0 false 0
pick_case "a clean merge with green gates" "$a" 0
a="$tmp/pz1"; mk "$a" 0 false 2; mk "$a" 2 false 0
pick_case "a red clean merge that round 2 repaired: round 2" "$a" 2
a="$tmp/pz2"; mk "$a" 0 false 1; mk "$a" 2 false 2; mk "$a" 3 false 3
pick_case "a red clean merge whose repairs made it worse: round 0 (the [gates failed] draft, as before)" "$a" 0
a="$tmp/pz3"; mk "$a" 0 false 2; mk "$a" 2 false 2; mk "$a" 3 false 1
pick_case "a red clean merge: round 3 repaired it furthest" "$a" 3
a="$tmp/p5"; mk "$a" 0 true none; mk "$a" 1 false 2; mk "$a" 2 false 1 false no
pick_case "a round without a bundle is skipped" "$a" 1
a="$tmp/p6"; mk "$a" 1 false 2; mk "$a" 2 false 1; mk "$a" 3 false 1
text="$(bash "$scripts/pick-round.sh" "$a" 2>/dev/null)"
if [ "$(jq -r 'map(.round) | join(",")' "$a/agent-rounds.json")" = "1,2,3" ]; then ok "agent-rounds.json still unions every round's record"; else bad "agent-rounds.json: $(cat "$a/agent-rounds.json")"; fi
if grep -q "^OUTPUT gates_dirs=.*gates-3-e2e" <<<"$text"; then ok "the chosen round's gate directories are passed on"; else bad "gates_dirs: $text"; fi

# ---- gate JOB results (GATES_RESULT/GATES_FAILED): a round whose gate job did not finish green is not green ----------------
pick_env_case() { # NAME ALL_DIR WANT_ROUND ENV_ASSIGNMENTS...
  local name="$1" all="$2" want="$3" text; shift 3
  text="$(env "$@" bash "$scripts/pick-round.sh" "$all" 2>/dev/null)"
  if [ "$(out "$text" round)" = "$want" ]; then ok "gate job result: $name -> round $want"; else bad "gate job result: $name: got round [$(out "$text" round)], want $want"; fi
}
# Round 3's e2e job never ran (cancelled for want of a runner): only its static gates.json exists and reports zero failed gates.
# With GATES_RESULT unset that looked green; with the real job results it loses to round 1, which reported all green.
a="$tmp/g1"; mk "$a" 1 false 0; mk "$a" 3 false 0; rm -rf "$a/gates-3-e2e"
pick_env_case "a cancelled round 3 (static-only, 0 failed gates in files) loses to a fully reported green round 1" "$a" 1 GATES_RESULT="1=success 3=cancelled" GATES_FAILED="1=0 3=0"
pick_env_case "GATES_RESULT unset: the same round 3 still scores green (old behaviour)" "$a" 3
pick_env_case "a round 3 whose job succeeded but reported failed=1 (a gate job crashed) loses to green round 1" "$a" 1 GATES_RESULT="1=success 3=success" GATES_FAILED="1=0 3=1"
pick_env_case "a round 3 whose job succeeded with failed=0 stays the candidate" "$a" 3 GATES_RESULT="1=success 3=success" GATES_FAILED="1=0 3=0"
a="$tmp/g2"; mk "$a" 1 false 2; mk "$a" 3 false 0; rm -rf "$a/gates-3-e2e"
pick_env_case "a reported red round 1 (2 failed gates) beats a round 3 whose gate job never finished" "$a" 1 GATES_RESULT="1=success 3=abandoned" GATES_FAILED="1=2 3="
a="$tmp/g3"; mk "$a" 0 false 0
pick_env_case "a skipped gate job (round 0 on the conflict path) does not change the scoring" "$a" 0 GATES_RESULT="0=skipped" GATES_FAILED="0="

# ---- candidates are ranked by how much is left to fix, not by how many gates are red ---------------------------------------
counts() { # ALL N ID=COUNT...: round N's static gates.json with these failed gates
  local all="$1" n="$2" g='[]' kv; shift 2
  for kv in "$@"; do g="$(jq -c --arg id "${kv%%=*}" --argjson c "${kv#*=}" '. + [{id: $id, status: "fail", count: $c}]' <<<"$g")"; done
  jq -n --argjson g "$g" '{gates: $g}' > "$all/gates-$n-static/gates.json"
}
score_is() { # NAME ALL N WANT
  local got; got="$(bash -c '. "$1/lib.sh"; round_score "$2" "$3"' _ "$scripts" "$2" "$3")"
  if [ "$got" = "$4" ]; then ok "score: $1 -> $4"; else bad "score: $1: got [$got], want $4"; fi
}
# PR 173: round A failed 3 gates (37 type errors, 81 tests, 1 lint), round B 4 (2 type errors, 1 test, 8 files over a cap, an e2e build failure).
a="$tmp/v1"; mk "$a" 1 false 0; mk "$a" 2 false 0
counts "$a" 1 typecheck=37 unit=81 lint=1; counts "$a" 2 typecheck=2 unit=1 lint-caps=8 e2e=25
score_is "37 type errors, 81 failed tests, 1 lint error" "$a" 1 119
score_is "2 type errors, 1 failed test, 8 over-cap files, an e2e build failure" "$a" 2 36
pick_case "fewer errors beat fewer red gates" "$a" 2
base_case "and round 3 repairs that candidate" "$a" repair 2
a="$tmp/v2"; mk "$a" 1 false 0; counts "$a" 1 typecheck=5000 unit=900 lint=900 format=900 e2e=900 lint-caps=900
score_is "error counts are not capped" "$a" 1 9500
a="$tmp/v4"; mk "$a" 1 false 0; mk "$a" 2 false 0; counts "$a" 1 typecheck=250; counts "$a" 2 typecheck=1500
score_is "1500 type errors score 1500, so 1500 -> 250 is progress" "$a" 2 1500
pick_case "250 type errors beat 1500, whichever round came later" "$a" 1
base_case "and round 3 repairs the 250, not the later 1500" "$a" repair 1
a="$tmp/v5"; mk "$a" 1 false 0; counts "$a" 1 typecheck=5000000000
score_is "no count reaches the unresolved tier" "$a" 1 999999999
a="$tmp/v3"; mk "$a" 1 false 0
jq -n '{gates: [{id: "install", status: "fail", count: 1}, {id: "typecheck", status: "skip", note: "skipped: dependency install failed"}, {id: "e2e", status: "skip", note: "no Playwright specs in scope"}]}' > "$a/gates-1-static/gates.json"
score_is "a gate that could not run costs 25, an ordinary skip nothing" "$a" 1 26

# ---- a resumed round 0 (resume-candidate.sh) holds the previous run's work: a base while unresolved too -------------------
resumed() { jq '.resumed = {pr: "7"}' "$1/round-0/sync-facts.json" > "$1/r.tmp" && mv "$1/r.tmp" "$1/round-0/sync-facts.json"; } # ALL
a="$tmp/rs1"; mk "$a" 0 true none false yes 3; resumed "$a"
base_case "resumed and unresolved, rounds 1 and 2 crashed: continue round 0, never a retry from scratch" "$a" repair 0 ""
a="$tmp/rs2"; mk "$a" 0 true none false yes 3; resumed "$a"; mk "$a" 1 true none false yes 1
base_case "resumed and unresolved, round 1 got further: continue round 1" "$a" repair 1 ""

# ---- what the model cost this run: one line in the log and on the run's summary page ---------------------------------------
cost_of() { jq --argjson c "$3" '.agent.rounds[0].estimated_cost_usd = $c' "$1/round-$2/sync-facts.json" > "$1/f.tmp" && mv "$1/f.tmp" "$1/round-$2/sync-facts.json"; }
a="$tmp/pc"; mk "$a" 1 false 2; mk "$a" 2 false 1; mk "$a" 3 false 0
cost_of "$a" 1 0.0364; cost_of "$a" 2 0.0451; cost_of "$a" 3 0.8984
: > "$tmp/pc.summary"
text="$(GITHUB_STEP_SUMMARY="$tmp/pc.summary" bash "$scripts/pick-round.sh" "$a" 2>&1)"
if grep -q -F 'Model cost of this run: $0.980 over 3 model round(s).' <<<"$text" && grep -q -F 'Model cost of this run: $0.980 over 3 model round(s).' "$tmp/pc.summary"; then ok "the cost of all rounds is summed, in the job log and on the summary page"; else bad "cost line: text=[$text] summary=[$(cat "$tmp/pc.summary")]"; fi
a="$tmp/pd"; mk "$a" 1 false 2; jq '.agent.rounds[0].skipped = true' "$a/round-1/sync-facts.json" > "$a/f.tmp" && mv "$a/f.tmp" "$a/round-1/sync-facts.json"
: > "$tmp/pd.summary"
text="$(GITHUB_STEP_SUMMARY="$tmp/pd.summary" bash "$scripts/pick-round.sh" "$a" 2>&1)"
if ! grep -q 'Model cost' <<<"$text" && [ ! -s "$tmp/pd.summary" ]; then ok "a round that was skipped (no model call) adds no cost line"; else bad "skipped round: text=[$text] summary=[$(cat "$tmp/pd.summary")]"; fi

exit "$([ "$fails" -eq 0 ] && echo 0 || echo 1)"
