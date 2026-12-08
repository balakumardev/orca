#!/usr/bin/env bash
# Regression test: `agent-round.sh prepare` must survive a long customization log and a long check output under
# `set -euo pipefail`, and must not hand fork scaffolding to the model.
# Run: bash custom/scripts/test/test-agent-round-prepare.sh      (needs git, jq, node, awk; no network, no pnpm; every key is fake)
#
# The bug: the prompt-building part of prepare ran `git log ... | head -c 6000` and `jq ... | head -c 7000`. When the producer
# writes more than the consumer reads, `head` exits, the producer dies of SIGPIPE, pipefail makes the substitution exit 141 and
# `set -e` ends prepare: the paid sync run died right after "merge outcome: conflicts" and never reached the model. The log grew
# past 6000 bytes once commits with long bodies that touch CLAUDE.md and .claude/skills (which the log did not exclude) landed.
#
# Needs a LARGE input to be deterministic: git (or jq) must still be writing when head exits, so the logs here are far bigger
# than a pipe buffer (about 200 KB). Real inputs are smaller; the failure there depends on timing, the fix does not.
#
# Prove the test bites: run it against the pre-fix agent-round.sh, it must FAIL there.
#   d="$(mktemp -d)"; mkdir -p "$d/custom"; cp -R custom/scripts custom/agent "$d/custom/"     # agent/ holds the prompt template
#   git show fork/custom:custom/scripts/agent-round.sh > "$d/custom/scripts/agent-round.sh"
#   SCRIPTS_DIR="$d/custom/scripts" bash custom/scripts/test/test-agent-round-prepare.sh        # exits 1
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
new_scripts="$(cd "$here/.." && pwd)"
scripts="${SCRIPTS_DIR:-$new_scripts}" # the scripts under test; a copy with the pre-fix agent-round.sh shows the test bites
for tool in git jq node awk base64 od rev openssl; do command -v "$tool" >/dev/null 2>&1 || { echo "missing tool: $tool"; exit 2; }; done
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid
unset GITHUB_OUTPUT GITHUB_STEP_SUMMARY

FAKE_KEY="fake-key-0123456789abcdefghijklmnopqrstuvwxyz"
fails=0
ok() { printf 'ok   %s\n' "$1"; }
bad() { printf 'FAIL %s\n' "$1"; fails=$((fails + 1)); }
check() { local name="$1"; shift; if "$@" >/dev/null 2>&1; then ok "$name"; else bad "$name"; fi; }

# ---- a fork history shaped like the real one -------------------------------------------------------------------------------
# upstream: src/alpha.ts, src/epsilon.ts, src/gamma.ts (we never touch it), CLAUDE.md. The fork adds, one commit each and every one with the trailer and a body
# about as long as a real pull request's (2.7 KB): 60 commits that only touch CLAUDE.md and our skill, 20 that only touch
# custom/** and .github/workflows/custom-*, 9 that change product files, and one that changes a product file AND CLAUDE.md.
body() { awk -v n="$1" 'BEGIN { for (i = 1; i <= n; i++) print "Line " i ": the stacked sidebar layout and the activity agent cycle shortcut keep working after a sync." }'; }
src="$tmp/source"
git init -q -b main "$src"
(
  cd "$src"
  mkdir src
  for f in alpha epsilon gamma; do seq 1 60 | sed "s/^/$f line /" > "src/$f.ts"; done
  echo '# notes' > CLAUDE.md
  git add -A && git commit -q -m "upstream 1.0.0" && git tag v1.0.0
  git branch custom
  awk 'NR == 5 { print "alpha UPSTREAM"; next } { print }' src/alpha.ts > src/alpha.new && mv src/alpha.new src/alpha.ts
  git add -A && git commit -q -m "upstream 1.0.1" && git tag v1.0.1
  git checkout -q custom
  mkdir -p custom/scripts .claude/skills/fork-x .github/workflows
  echo v1.0.0 > custom/BASE
  git add -A && git commit -q -m "fork base" -m "Orca-Custom-Patch: fork-base"
  patch() { git commit -q -m "$1" -m "$(body 24)" -m "Orca-Custom-Patch: test"; } # SUBJECT; the files are already staged
  for i in $(seq 1 60); do
    echo "note $i" >> CLAUDE.md; echo "skill $i" >> .claude/skills/fork-x/SKILL.md
    git add -A; patch "docs: scaffold-notes-$i"
  done
  for i in $(seq 1 20); do
    echo "pipeline $i" >> custom/scripts/x.sh; echo "# $i" >> .github/workflows/custom-x.yml
    git add -A; patch "fix(sync): pipeline-$i"
  done
  awk 'NR == 5 { print "alpha CUSTOM"; next } { print }' src/alpha.ts > src/alpha.new && mv src/alpha.new src/alpha.ts
  git add -A; patch "feat: product-0"
  for i in $(seq 1 8); do
    awk -v t="epsilon CUSTOM $i" -v n="$((i * 5))" 'NR == n { print t; next } { print }' src/epsilon.ts > src/epsilon.new && mv src/epsilon.new src/epsilon.ts
    git add -A; patch "feat: product-$i"
  done
  echo 'export const zeta = 1' > src/zeta.ts; echo "zeta note" >> CLAUDE.md
  git add -A; patch "feat: zeta-with-notes"
)
BASE_SHA="$(git -C "$src" rev-parse custom)"
UPSTREAM_SHA="$(git -C "$src" rev-parse 'v1.0.1^{commit}')"
old_log_bytes="$(git -C "$src" log --no-merges --grep='^Orca-Custom-Patch:' --format='- %h: %s%n%b' "$BASE_SHA" -- . ':(exclude)custom' ':(exclude).github' ':(exclude)CUSTOM.md' | wc -c | tr -d ' ')"
echo "fixture: the pre-fix log (excludes only custom, .github, CUSTOM.md) is $old_log_bytes bytes; the limit is 6000"
check "fixture: the pre-fix log is far over the 6000-byte limit and over a pipe buffer" test "$old_log_bytes" -gt 150000

# ---- a stub model ----------------------------------------------------------------------------------------------------------
mkdir "$tmp/bin"
cat > "$tmp/bin/claude" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
mode="$(cat "$(dirname "$0")/mode")"
cat > /dev/null
case "$mode" in
  resolve) seq 1 60 | sed "s/^/alpha merged line /" > src/alpha.ts ;;
  # ours; a file no customization owns (editable since the broad repair scope, 2026-12-01); and fork scaffolding (never editable)
  repair-owned) echo 'epsilon REPAIRED' >> src/epsilon.ts; echo 'gamma TOUCHED' >> src/gamma.ts; echo 'claude TOUCHED' >> CLAUDE.md ;;
  noop) : ;;
esac
printf '{"type":"result","subtype":"success","is_error":false,"num_turns":3,"result":"done","usage":{"input_tokens":10,"output_tokens":5}}\n'
STUB
chmod +x "$tmp/bin/claude"
export PATH="$tmp/bin:$PATH"

# round NAME MODE STUB ROUND TIER [PREV_NAME [PREV_GATES_DIR]]   (RS=DIR in front of the call: run it with another scripts dir)
round() {
  local name="$1" mode="$2" stub="$3" n="$4" tier="$5" prev="${6:-}" gates="${7:-}" repo="$tmp/$1.repo" sd="${RS:-$scripts}"
  git clone -q --no-hardlinks "$src" "$repo"; git -C "$repo" checkout -q custom
  # AFTER_CLONE_FILES: paths to create (empty, untracked) in the fresh clone, for a test that needs a file the fixture history does not have
  local af; for af in ${AFTER_CLONE_FILES:-}; do mkdir -p "$repo/$(dirname "$af")"; : > "$repo/$af"; done
  printf '%s' "$stub" > "$tmp/bin/mode"
  local env_=(SYNC_OUT="$tmp/$name.out" TOOLS_DIR="$sd" ROUND="$n" MODE="$mode" TIER="$tier" RUNNER_TEMP="$tmp/$name.runner"
    UPSTREAM_SHA="$UPSTREAM_SHA" BASE_SHA="$BASE_SHA" BASE_BRANCH=custom BRANCH="sync/test-$name" LABEL=test TAG=v1.0.1 IS_TEST=true TAG_IS_RELEASE=false)
  [ -z "$prev" ] || env_+=(PREV_DIR="$tmp/$prev.out")
  [ -z "$gates" ] || env_+=(PREV_GATES="$gates")
  mkdir -p "$tmp/$name.runner"; : > "$tmp/$name.summary"
  # An && chain: this subshell sits in an `||` list, where `set -e` is off, so every step must be chained to stop the next one.
  ( cd "$repo" \
    && env "${env_[@]}" ${PREPARE_SANDBOX:+AGENT_SANDBOX=1} bash "$sd/agent-round.sh" prepare > "$tmp/$name.prepare.log" 2>&1 \
    && env "${env_[@]}" OCGO_API_KEY="$FAKE_KEY" bash "$sd/agent-round.sh" run > "$tmp/$name.run.log" 2>&1 \
    && env "${env_[@]}" GITHUB_STEP_SUMMARY="$tmp/$name.summary" bash "$sd/agent-round.sh" finish > "$tmp/$name.finish.log" 2>&1
  ) || { bad "round $name ran to the end"; sed 's/^/    /' "$tmp/$name".*.log | tail -n 8; return 1; }
  ok "round $name ran to the end"
}
# block_bytes FILE START_REGEX END_REGEX: bytes of the lines strictly between the two matching lines
block_bytes() { awk -v s="$2" -v e="$3" '$0 ~ e { on = 0 } on { print } $0 ~ s { on = 1 }' "$1" | wc -c | tr -d ' '; }

# ---- (a) a customization log far over 6000 bytes ---------------------------------------------------------------------------
echo "round 1 (first): the customization log is over 6000 bytes and over a pipe buffer"
round r1 first resolve 1 flash || true
prompt="$tmp/r1.out/agent-prompt.txt"
if [ -s "$prompt" ]; then
  start='^OUR CUSTOMIZATIONS'; end='^If upstream already implements'
  n="$(block_bytes "$prompt" "$start" "$end")"
  check "prepare exited 0 and wrote a prompt" test -s "$prompt"
  check "the customization block is at most the intended 6000 bytes (plus its line breaks)" test "$n" -le 6003
  check "the customization block is not empty" test "$n" -gt 1000
  check "the scaffolding-only commits (CLAUDE.md and our skill) are not in the prompt" test -z "$(grep -F 'scaffold-notes' "$prompt" || true)"
  check "the pipeline-only commits (custom/**, custom workflows) are not in the prompt" test -z "$(grep -F 'pipeline-' "$prompt" || true)"
  check "the newest product commit that also touched CLAUDE.md IS in the prompt" grep -q -F 'zeta-with-notes' "$prompt"
  check "a product commit is in the prompt" grep -q -F 'feat: product-' "$prompt"
else
  bad "prepare produced no prompt (it died before the model step)"
fi

# ---- (b) a check output far over the 28000 byte budget, and item 2: what a repair round may edit --------------------------------------
echo "round 2 (repair): the check output is far over the budget and over a pipe buffer"
# Round 2 repairs a candidate round 1 made. Make that candidate with the FIXED scripts, so that this part is judged on its own
# even when the scripts under test are the pre-fix ones (round 1 above would have died there).
RS="$new_scripts" round r1b first resolve 1 flash || true
mkdir -p "$tmp/gates/gates-1-static"
node -e '
  const gates = []
  for (let i = 1; i <= 60; i++) {
    const tail = (i === 1 ? "FIRST-GATE-MARK\n" : "") + (i === 60 ? "LAST-GATE-MARK\n" : "") + Array.from({ length: 70 }, (_, k) => `gate ${i} output line ${k} ${"x".repeat(30)}`).join("\n")
    gates.push({ id: `g${i}`, name: `Gate ${i}`, status: "fail", exit_code: 1, seconds: 1, note: "", warnings: [], output_tail: tail })
  }
  process.stdout.write(JSON.stringify({ schema: 1, mode: "sync", gates }))
' > "$tmp/gates/gates-1-static/gates.json"
gates_bytes="$(jq -r '.gates[] | select(.status == "fail") | "### \(.name) (exit \(.exit_code))\n\(.output_tail)"' "$tmp/gates/gates-1-static/gates.json" | wc -c | tr -d ' ')"
check "fixture: the failing gates' output is far over the budget and over a pipe buffer" test "$gates_bytes" -gt 150000
if [ -s "$tmp/r1b.out/merge.bundle" ] && round r2 repair noop 2 flash r1b "$tmp/gates"; then
  prompt2="$tmp/r2.out/agent-prompt.txt"
  n="$(block_bytes "$prompt2" '^CHECK OUTPUT' '^FINISH by printing')"
  check "prepare exited 0 for a repair round with a huge check output" test -s "$prompt2"
  check "the check block is truncated to about 28000 bytes, not empty" test "$n" -gt 1000 -a "$n" -le 28300
  # Changed on purpose (fair-share budget, see failing_gates_block in lib.sh): the old block cut every gate to its last 4000 characters and
  # then the WHOLE block to 28000 bytes, so the first gates filled it and gate 60 never appeared. Now every failing gate gets an equal share.
  check "the check block shows the first AND the last failing gate (no gate is starved)" test "$(grep -c -E '^### Gate (1|60) \(exit 1\)' "$prompt2")" -eq 2
  check "a gate whose output does not fit shows the END of its output (where the failure is)" grep -q -F 'gate 60 output line 69' "$prompt2"
  check "a gate whose output does not fit loses the START of its output" test -z "$(grep -F -e 'FIRST-GATE-MARK' -e 'LAST-GATE-MARK' "$prompt2" || true)"
  check "the repair prompt's customization block is also bounded" test "$(block_bytes "$prompt2" '^OUR CUSTOMIZATIONS' '^If upstream already implements')" -le 6003
  # item 2: our-files.txt is the plain diff of our commits, so it lists CLAUDE.md and the skill; nothing may EDIT them.
  check "our-files.txt lists the scaffolding (it is a plain diff)" grep -q -x 'CLAUDE.md' "$tmp/r2.out/our-files.txt"
  check "the repair prompt offers the product files we own for editing" grep -q -F -- '- src/epsilon.ts (owned by a customization)' "$prompt2"
  check "the repair prompt does not offer CLAUDE.md for editing" test -z "$(grep -F 'CLAUDE.md' <(sed -n '/^FILES YOU MAY EDIT/,/^FINISH by printing/p' "$prompt2") || true)"
  check "the repair prompt does not offer our skill for editing" test -z "$(grep -F '.claude/skills' <(sed -n '/^FILES YOU MAY EDIT/,/^FINISH by printing/p' "$prompt2") || true)"
  check "the repair prompt does not offer custom/** or .github for editing" test -z "$(grep -E -- '^- (custom/|\.github/)' "$prompt2" || true)"
  allowed="$tmp/r2.out/allowed-edit-files.txt"
  # Changed on purpose (the broad repair scope): src/gamma.ts is upstream's and no customization owns it, so a repair round may edit it too.
  check "allowed-edit-files: the conflicted, the owned and the other editable files of the release" test "$(tr '\n' ' ' < "$allowed")" = "src/alpha.ts src/epsilon.ts src/gamma.ts src/zeta.ts "
  check "allowed-edit-files.tsv keeps the kinds: conflicted, owned, and release for the file nobody owns" test "$(tr '\t\n' ': ' < "$tmp/r2.out/allowed-edit-files.tsv")" = "content:src/alpha.ts owned:src/epsilon.ts release:src/gamma.ts owned:src/zeta.ts "
  check "the stop check is handed the same list, kinds included" test "$(tr '\t\n' ': ' < "$tmp/r2.out/stop-check-files.tsv")" = "content:src/alpha.ts owned:src/epsilon.ts release:src/gamma.ts owned:src/zeta.ts "
  check "the repair prompt lists only the conflicted and owned files, and states the broad rule once" bash -c "! grep -q -x -- '- src/gamma.ts.*' '$prompt2' && grep -q -F 'and also any other regular file of upstream' '$prompt2'"
  check "allowed-edit-files: no CLAUDE.md, no skill, no custom/**, no workflow" test -z "$(grep -E -- '^(CLAUDE.md|\.claude/|custom/|\.github/)' "$allowed" || true)"
fi

# ---- (c) the hunk-survival advisory: shown to the model, and the NEW path of a moved file becomes editable ----------------------------
echo "round 3 (repair): the previous gates carry the advisory hunk-survival findings and their json"
mkdir -p "$tmp/gates3/gates-1-static"
jq -n '{schema: 1, mode: "sync", gates: [
  {id: "unit", name: "Unit tests", status: "fail", exit_code: 1, seconds: 1, note: "", warnings: [], output_tail: "THE-OLD-TAIL", details: " FAIL  src/x.test.ts > a test\nDETAILS-MARK"},
  {id: "hunk-survival", name: "Our lines survive the merge (advisory)", status: "pass", exit_code: 0, seconds: 1, note: "", output_tail: "",
   warnings: ["`src/old/gamma.ts` -> `src/gamma.ts`: 1 of 2 significant lines we added are missing from the merged file, e.g. `lostLineMark()`"]}]}' > "$tmp/gates3/gates-1-static/gates.json"
jq -n '{checked: 5, affected: 4, files: [
  {old: "src/old/gamma.ts", mapped: "src/gamma.ts", missing: 1, total: 2, removed: false, samples: ["lostLineMark()"]},
  {old: "src/old/deleted.ts", mapped: "src/old/deleted.ts", missing: 3, total: 3, removed: true, samples: ["x"]},
  {old: "CLAUDE.md", mapped: "CLAUDE.md", missing: 1, total: 1, removed: false, samples: ["y"]},
  {old: "src/escape.ts", mapped: "../outside.ts", missing: 1, total: 1, removed: false, samples: ["z"]}]}' > "$tmp/gates3/gates-1-static/hunk-survival.json"
if [ -s "$tmp/r1b.out/merge.bundle" ] && round r3 repair noop 3 flash r1b "$tmp/gates3"; then
  prompt3="$tmp/r3.out/agent-prompt.txt"
  check "the repair prompt shows the advisory block with its heading" grep -q -F 'Advisory, not a failing check: lines of ours that vanished.' "$prompt3"
  check "the advisory block carries the finding of the gate" grep -q -F 'lostLineMark()' "$prompt3"
  check "the advisory block tells the model where to read upstream's file" grep -q -F "git show $UPSTREAM_SHA:<new path>" "$prompt3"
  check "the failing gate shows its details, not its bare tail" bash -c 'grep -q -F DETAILS-MARK "$1" && ! grep -q -F THE-OLD-TAIL "$1"' _ "$prompt3"
  check "the NEW path of the file that lost lines is offered for editing" grep -q -F -- '- src/gamma.ts (a file of ours that lost lines in the merge' "$prompt3"
  allowed3="$tmp/r3.out/allowed-edit-files.txt"
  check "allowed-edit-files: the moved file's new path is allowed too" test "$(tr '\n' ' ' < "$allowed3")" = "src/alpha.ts src/epsilon.ts src/gamma.ts src/zeta.ts "
  check "a removed file, fork scaffolding and a path that leaves the repository are not made editable" test -z "$(grep -E -- 'deleted.ts|CLAUDE.md|outside|escape' "$allowed3" || true)"
  check "the stop check is told which files the report must account for: the NEW path of a moved file" test "$(cat "$tmp/r3.out/stop-check-lost-files.txt")" = "src/gamma.ts"
  check "a round with no advisory has an empty list" test ! -s "$tmp/r2.out/stop-check-lost-files.txt"
  check "round 2 (no hunk-survival gate) has no advisory block" test -z "$(grep -F 'Advisory, not a failing check' "$tmp/r2.out/agent-prompt.txt" || true)"
fi

# ---- (d) a forged hunk-survival.json widens nothing ------------------------------------------------------------------------------------
# The json comes from a gates artifact written by a job that also runs third-party install and test code. hunk_survival_edit_files is run
# on its own (extracted from agent-round.sh) in a scratch repo whose work tree holds a file the new release does not have.
echo "hunk_survival_edit_files: only files of the new release's tree, and the dropped ones are logged"
fx="$tmp/forge"
mkdir -p "$fx/repo/src/dir" "$fx/repo/.github/workflows" "$fx/gates/gates-1-static" "$fx/out"
(
  cd "$fx/repo"
  git init -q -b main
  echo a > src/real.ts; echo b > src/dir/x.ts; echo c > .github/workflows/ci.yml; echo d > CLAUDE.md
  git add -A && git commit -q -m release
  echo e > src/forged.ts # in the work tree, not in the release
)
fx_sha="$(git -C "$fx/repo" rev-parse HEAD)"
jq -n --arg sha "$fx_sha" '{upstream_sha: $sha}' > "$fx/out/sync-facts.json"
jq -n '{checked: 9, affected: 9, files: [
  {old: "src/old.ts", mapped: "src/real.ts", removed: false},
  {old: "x", mapped: "src/forged.ts", removed: false},
  {old: "x", mapped: "src/dir", removed: false},
  {old: "x", mapped: "../outside.ts", removed: false},
  {old: "x", mapped: "/etc/passwd", removed: false},
  {old: "x", mapped: "CLAUDE.md", removed: false},
  {old: "x", mapped: ".github/workflows/ci.yml", removed: false},
  {old: "x", mapped: ".git/config", removed: false},
  {old: "x", mapped: 42, removed: false},
  {old: "gone", mapped: "src/dir/x.ts", removed: true}]}' > "$fx/gates/gates-1-static/hunk-survival.json"
if forged_out="$(cd "$fx/repo" && SYNC_OUT="$fx/out" PREV_GATES="$fx/gates" bash -c '
  set -euo pipefail
  . "$1/lib.sh"
  eval "$(awk "/^hunk_survival_edit_files\\(\\)/,/^}/" "$1/agent-round.sh")"
  hunk_survival_edit_files' _ "$scripts" 2> "$fx/log.txt")"; then
  check "a forged json: only the real file of the release is accepted" test "$forged_out" = "src/real.ts"
  check "a file that is only in the work tree is not accepted (it is not in the release)" test -z "$(grep -x 'src/forged.ts' <<<"$forged_out" || true)"
  check "the dropped paths are logged, not silently lost" grep -q -F 'ignoring the path' "$fx/log.txt"
  check "a file the check marked as removed is not a candidate" test -z "$(grep -x 'src/dir/x.ts' <<<"$forged_out" || true)"
else
  bad "hunk_survival_edit_files ran under set -euo pipefail with a forged json"; sed 's/^/    /' "$fx/log.txt" | tail -n 8
fi

# ---- (e) a repair of round 0: the merge needed no model (no conflicted file at all) and a gate failed ---------------------------------
# custom-sync.yml, agent2's fourth case. Round 0 is what the merge job uploads for a clean merge: `sync-merge.sh start` commits it and
# writes merge.bundle and sync-facts.json. v1.0.2 changes only src/gamma.ts, which no customization touches, so the merge is clean.
echo "round 2 (repair of round 0): a clean merge whose typecheck failed"
(
  cd "$src"
  git checkout -q --detach v1.0.0
  awk 'NR == 3 { print "gamma UPSTREAM"; next } { print }' src/gamma.ts > src/gamma.new && mv src/gamma.new src/gamma.ts
  git add -A && git commit -q -m "upstream 1.0.2" && git tag v1.0.2
  git checkout -q custom
)
UP2_SHA="$(git -C "$src" rev-parse 'v1.0.2^{commit}')"
git clone -q --no-hardlinks "$src" "$tmp/r0.repo"; git -C "$tmp/r0.repo" checkout -q custom
if (cd "$tmp/r0.repo" && SYNC_OUT="$tmp/r0.out" UPSTREAM_SHA="$UP2_SHA" BASE_SHA="$BASE_SHA" BASE_BRANCH=custom BRANCH=sync/test-r0 LABEL=test TAG=v1.0.2 \
     IS_TEST=true TAG_IS_RELEASE=false bash "$new_scripts/sync-merge.sh" start > "$tmp/r0.start.log" 2>&1); then
  check "fixture: round 0 is a clean merge with no conflict, committed and bundled" \
    bash -c '[ "$(jq -r ".outcome + \" \" + (.conflicts | length | tostring) + \" \" + (.unresolved | tostring)" "$1/sync-facts.json")" = "clean 0 false" ] && [ -s "$1/merge.bundle" ]' _ "$tmp/r0.out"
  mkdir -p "$tmp/gates0/gates-0-static" "$tmp/gates0/gates-0-e2e"
  jq -n '{schema: 1, mode: "sync", gates: [
    {id: "install", name: "Install", status: "pass", exit_code: 0, seconds: 1, note: "", warnings: [], output_tail: ""},
    {id: "typecheck", name: "Typecheck", status: "fail", exit_code: 2, seconds: 1, note: "", warnings: [], output_tail: "tail",
     details: "src/epsilon.ts(5,10): error TS2305: Module has no exported member ROUND0-TYPECHECK-MARK"}]}' > "$tmp/gates0/gates-0-static/gates.json"
  jq -n '{schema: 1, mode: "sync", gates: [{id: "e2e", name: "e2e", status: "pass", exit_code: 0, seconds: 1, note: "", warnings: [], output_tail: ""}]}' > "$tmp/gates0/gates-0-e2e/gates.json"
  if UPSTREAM_SHA="$UP2_SHA" round r0rep repair repair-owned 2 flash r0 "$tmp/gates0"; then
    p0="$tmp/r0rep.out/agent-prompt.txt"
    files0="$(sed -n '/^FILES YOU MAY EDIT/,/^CHECK OUTPUT/p' "$p0" | grep -E '^- ' || true)"
    check "zero conflicted files: FILES lists only the product files our customizations own" test "$files0" = "$(printf '%s\n' '- src/alpha.ts (owned by a customization)' '- src/epsilon.ts (owned by a customization)' '- src/zeta.ts (owned by a customization)')"
    check "zero conflicted files: no file is described as conflicted" test -z "$(grep -F 'conflicted in the merge' "$p0" || true)"
    check "zero conflicted files: the repair prompt says the merge may have had no conflict at all" grep -q -F 'or none: then git merged every file by itself' "$p0"
    check "zero conflicted files: the round is not skipped (agent-plan.json)" test "$(jq -r '"\(.skip) \(.mode) \(.files)"' "$tmp/r0rep.out/agent-plan.json")" = "false repair 3"
    check "the failing gate of round 0 is in CHECK OUTPUT (read from gates-0-static/gates.json)" grep -q -F 'ROUND0-TYPECHECK-MARK' "$p0"
    check "allowed-edit-files: the product files we own, plus src/gamma.ts (upstream's, no customization owns it: the broad scope)" test "$(tr '\n' ' ' < "$tmp/r0rep.out/allowed-edit-files.txt")" = "src/alpha.ts src/epsilon.ts src/gamma.ts src/zeta.ts "
    f0="$tmp/r0rep.out/sync-facts.json"
    # Changed on purpose (the broad repair scope): the v1.4.284 case. The model fixed an upstream file that no customization owns and finish
    # used to reset the fix ("it was not allowed to touch"); now the edit stays, is recorded as an edit to an upstream file, and a caveat names it.
    check "the edit to our file and the edit to an upstream file no customization owns are kept and recorded as repair edits" test "$(jq -c '.repair_edits' "$f0")" = '["src/epsilon.ts","src/gamma.ts"]'
    check "the edit to the upstream file is recorded as such (the PR body names it)" test "$(jq -c '.repair_upstream_edits' "$f0")" = '["src/gamma.ts"]'
    check "the edit to fork scaffolding is reverted and reported" test "$(jq -c '.out_of_scope' "$f0")" = '["CLAUDE.md"]'
    check "the candidate is resolved and carries round 2's own record (and none of round 0, which has none)" test "$(jq -r '"\(.unresolved) \([.agent.rounds[].round] | join(","))"' "$f0")" = "false 2"
    m0="$(jq -r .merge_sha "$f0")"
    check "the repaired merge keeps round 0's two parents (the base and the link commit)" \
      test "$(git -C "$tmp/r0rep.repo" rev-parse "$m0^1") $(git -C "$tmp/r0rep.repo" rev-parse "$m0^2")" = "$BASE_SHA $(jq -r .link_sha "$tmp/r0.out/sync-facts.json")"
    check "the repaired tree has upstream's change and both repair edits, and not the edit to fork scaffolding" \
      bash -c 'git -C "$1" show "$2:src/gamma.ts" | grep -q -x "gamma UPSTREAM" && git -C "$1" show "$2:src/gamma.ts" | grep -q -x "gamma TOUCHED" && git -C "$1" show "$2:src/epsilon.ts" | grep -q -x "epsilon REPAIRED" && ! git -C "$1" show "$2:CLAUDE.md" | grep -q "claude TOUCHED"' _ "$tmp/r0rep.repo" "$m0"
    check "the gates of the round see the edited files: our-files.txt now lists them" bash -c 'grep -q -x src/gamma.ts "$1" && grep -q -x src/epsilon.ts "$1"' _ "$tmp/r0rep.out/our-files.txt"
    check "the repaired candidate is bundled for the gates" test -s "$tmp/r0rep.out/merge.bundle"
  fi
else
  bad "fixture: sync-merge.sh start made round 0"; sed 's/^/    /' "$tmp/r0.start.log" | tail -n 8
fi

# ---- (f) the Playwright specs that were red in the previous e2e gate ----------------------------------------------------------------------
# red_e2e_specs reads the numbered failure headers of the e2e gate's full log (artifact gates-N-e2e/logs/e2e.log) and of its excerpts in gates.json. The
# list goes to the prompt, to the stop check (stop-check-e2e-specs.txt) and only names files that exist in this work tree: the artifact is data.
echo "red_e2e_specs: the failing specs of the e2e gate, checked against the work tree"
real="$here/fixtures/gate-logs/playwright-list-real-e2e.txt"
fe="$tmp/e2erepo"; mkdir -p "$fe/tests/e2e" "$fe/gates/gates-2-e2e/logs" "$fe/gates/gates-2-static" "$fe/elsewhere"
printf 'x\n' > "$fe/tests/e2e/worktree-jump-palette-new-worktree-discovery.spec.ts"
printf 'x\n' > "$fe/tests/e2e/worktree-jump-palette-project-create.spec.ts"
printf 'x\n' > "$fe/elsewhere/real.spec.ts"; ln -s "../elsewhere/real.spec.ts" "$fe/tests/e2e/linked.spec.ts"
red_specs() { # GATES_DIR: the function, extracted from agent-round.sh, run in the scratch work tree
  ( cd "$fe" && PREV_GATES="$1" bash -c '
    set -euo pipefail
    . "$1/lib.sh"
    eval "$(awk "/^red_e2e_specs\\(\\)/,/^}/" "$1/agent-round.sh")"
    red_e2e_specs' _ "$scripts" )
}
cp "$real" "$fe/gates/gates-2-e2e/logs/e2e.log"
check "the specs named by the failure headers of the full log, in order, each once" test "$(red_specs "$fe/gates" | tr '\n' ' ')" = "tests/e2e/worktree-jump-palette-new-worktree-discovery.spec.ts tests/e2e/worktree-jump-palette-project-create.spec.ts "
check "no previous gates: an empty list and exit 0" test -z "$(cd "$fe" && PREV_GATES="" bash -c '. "$1/lib.sh"; eval "$(awk "/^red_e2e_specs\\(\\)/,/^}/" "$1/agent-round.sh")"; red_e2e_specs' _ "$scripts")"
rm "$fe/gates/gates-2-e2e/logs/e2e.log"
jq -n '{schema: 1, gates: [{id: "e2e", name: "e2e", status: "fail", exit_code: 1, seconds: 1, note: "", warnings: [], output_tail: "", details: "  1) [electron-headless] › tests/e2e/worktree-jump-palette-project-create.spec.ts:112:5 › Cmd+J starts a worktree"}]}' > "$fe/gates/gates-2-e2e/gates.json"
check "with no full log, the excerpt in gates.json is read" test "$(red_specs "$fe/gates")" = "tests/e2e/worktree-jump-palette-project-create.spec.ts"
printf '%s\n' \
  '  1) [electron-headless] › tests/e2e/gone.spec.ts:3:5 › the file is not in this tree' \
  '  2) [electron-headless] › tests/e2e/../../etc/evil.spec.ts:3:5 › leaves the directory' \
  '  3) [electron-headless] › /etc/passwd.spec.ts:3:5 › an absolute path' \
  '  4) [electron-headless] › tests/e2e/linked.spec.ts:3:5 › a symlink' \
  '  5) [electron-headless] › src/not-a-spec.ts:3:5 › not under tests/e2e' \
  '  6) [electron-headless] › tests/e2e/worktree-jump-palette-project-create.spec.ts:9:9 › the same file again' \
  '    1) a line that is only indented text, not a header' > "$fe/forged.txt"
mkdir -p "$fe/gates/gates-2-e2e/logs" && cp "$fe/forged.txt" "$fe/gates/gates-2-e2e/logs/e2e.log"
check "a forged log: only an existing regular file under tests/e2e that is a *.spec.ts is kept" test "$(red_specs "$fe/gates")" = "tests/e2e/worktree-jump-palette-project-create.spec.ts"
for i in $(seq 1 12); do printf 'x\n' > "$fe/tests/e2e/many-$i.spec.ts"; printf '  %s) [electron-headless] › tests/e2e/many-%s.spec.ts:1:1 › t\n' "$i" "$i"; done > "$fe/gates/gates-2-e2e/logs/e2e.log"
check "at most 8 specs are handed on" test "$(red_specs "$fe/gates" | wc -l | tr -d ' ')" = 8

echo "round 2 (repair): the failed specs go to the prompt and to the stop check"
mkdir -p "$tmp/gates-e2e/gates-1-e2e/logs" "$tmp/gates-e2e/gates-1-static"
cp "$real" "$tmp/gates-e2e/gates-1-e2e/logs/e2e.log"
jq -n '{schema: 1, mode: "sync", gates: [{id: "e2e", name: "e2e", status: "fail", exit_code: 1, seconds: 1, note: "", warnings: [], output_tail: "29 passed", details: "2 failed"}]}' > "$tmp/gates-e2e/gates-1-e2e/gates.json"
if [ -s "$tmp/r1b.out/merge.bundle" ]; then
  if AFTER_CLONE_FILES="tests/e2e/worktree-jump-palette-new-worktree-discovery.spec.ts tests/e2e/worktree-jump-palette-project-create.spec.ts" PREPARE_SANDBOX=1 round r2e repair noop 2 flash r1b "$tmp/gates-e2e"; then
    pe="$tmp/r2e.out/agent-prompt.txt"
    check "stop-check-e2e-specs.txt lists the two specs" test "$(tr '\n' ' ' < "$tmp/r2e.out/stop-check-e2e-specs.txt")" = "tests/e2e/worktree-jump-palette-new-worktree-discovery.spec.ts tests/e2e/worktree-jump-palette-project-create.spec.ts "
    check "the prompt names them under the failing checks" bash -c "grep -q -F 'Playwright spec files that failed in the previous e2e check' '$pe' && grep -q -F -- '- tests/e2e/worktree-jump-palette-project-create.spec.ts' '$pe'"
    check "a sandboxed repair round with red specs gets the whole-spec rule and agent-e2e" bash -c "grep -q -F 'PLAYWRIGHT FAILURES' '$pe' && grep -q -F 'search the WHOLE spec file' '$pe' && grep -q -F 'agent-e2e tests/e2e/' '$pe'"
    check "the Playwright ban of the old prompt is gone, the raw command is still banned" bash -c "! grep -q 'there is no display here' '$pe' && grep -q -F 'or \`npx playwright\` yourself' '$pe'"
    check "the failing-gates block is still bounded" test "$(block_bytes "$pe" '^CHECK OUTPUT' '^FINISH by printing')" -le 28800
  fi
  if round r2f repair noop 2 flash r1b "$tmp/gates-e2e"; then
    pf="$tmp/r2f.out/agent-prompt.txt"
    check "a round without the sandbox is not told about agent-e2e" test -z "$(grep -F -e 'agent-e2e' -e 'PLAYWRIGHT FAILURES' "$pf" || true)"
    check "specs that do not exist in the work tree are not handed on (empty list, no block)" bash -c "test ! -s '$tmp/r2f.out/stop-check-e2e-specs.txt' && ! grep -q 'Playwright spec files that failed' '$pf'"
  fi
  if round r1c first resolve 1 flash "" ""; then
    check "a first round has no list of red specs" test ! -s "$tmp/r1c.out/stop-check-e2e-specs.txt"
  fi
  # An e2e gate that failed in its build never ran a spec: no failure header exists, so the list of red specs is empty, and a round that fixes the
  # build error used to finish without ever running a spec (v1.4.298 rehearsal, round 2). It is told the failure was masked, and to run agent-e2e itself.
  mkdir -p "$tmp/gates-masked/gates-1-e2e/logs" "$tmp/gates-masked/gates-1-static"
  printf 'Error: Command failed: pnpm run build:cli\nerror TS2353\n' > "$tmp/gates-masked/gates-1-e2e/logs/e2e.log"
  jq -n '{schema: 1, mode: "sync", gates: [{id: "e2e", name: "e2e", status: "fail", exit_code: 1, seconds: 1, note: "", warnings: [], output_tail: "build:cli failed", details: ""}]}' > "$tmp/gates-masked/gates-1-e2e/gates.json"
  if PREPARE_SANDBOX=1 round r2m repair noop 2 flash r1b "$tmp/gates-masked"; then
    pm="$tmp/r2m.out/agent-prompt.txt"
    check "a masked e2e failure: no red spec is named" test ! -s "$tmp/r2m.out/stop-check-e2e-specs.txt"
    check "a sandboxed repair round is told no spec ran and to run agent-e2e on the specs of ours" bash -c "grep -q -F 'failed before any spec ran' '$pm' && grep -q -F 'run agent-e2e' '$pm'"
  fi
  if round r2n repair noop 2 flash r1b "$tmp/gates-masked"; then
    check "without the sandbox the masked failure is stated but agent-e2e is not mentioned" bash -c "grep -q -F 'failed before any spec ran' '$tmp/r2n.out/agent-prompt.txt' && ! grep -q -F 'agent-e2e' '$tmp/r2n.out/agent-prompt.txt'"
  fi
  mkdir -p "$tmp/gates-greene/gates-1-e2e/logs"
  jq -n '{schema: 1, mode: "sync", gates: [{id: "e2e", name: "e2e", status: "pass", exit_code: 0, seconds: 1, note: "", warnings: [], output_tail: "31 passed", details: ""}]}' > "$tmp/gates-greene/gates-1-e2e/gates.json"
  if PREPARE_SANDBOX=1 round r2g repair noop 2 flash r1b "$tmp/gates-greene"; then
    check "a green e2e gate adds no masked-failure text" bash -c "! grep -q -F 'failed before any spec ran' '$tmp/r2g.out/agent-prompt.txt'"
  fi
fi

exit "$([ "$fails" -eq 0 ] && echo 0 || echo 1)"
