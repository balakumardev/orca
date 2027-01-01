#!/usr/bin/env bash
# Test for the round modes of agent-round.sh with a stub model: hunk counts, repair scope and prompt, no turn cap, the job summary
# line and the record of what a repair edited. Run: bash custom/scripts/test/test-agent-round-modes.sh   (needs git, jq, node, awk;
# no network, no pnpm). Every key here is fake. The key-leak guard itself is test-key-leak.sh.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
scripts="${SCRIPTS_DIR:-$(cd "$here/.." && pwd)}" # the scripts under test; a copy with an older sync-merge.sh shows the test bites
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

# Source: three files that upstream and the fork both changed (alpha: 1 hunk, beta: 3 far-apart hunks, gamma: 1 hunk), plus a
# file only the fork changed (epsilon: owned by a customization, not conflicted) and its test.
src="$tmp/source"
git init -q -b main "$src"
(
  cd "$src"
  mkdir src
  for f in alpha beta gamma epsilon; do seq 1 60 | sed "s/^/$f line /" > "src/$f.ts"; done
  echo 'test("e", () => {})' > src/epsilon.test.ts
  # upstream files that the broad repair scope never offers: a root file, gate machinery, a generated file and a test
  echo '{"name":"x"}' > package.json; mkdir config; echo 'export const gate = 1' > config/gate.mjs
  echo 'export const g = 1' > src/shared.generated.ts; echo 'test("s", () => { expect(1).toBe(1) })' > src/shared.test.ts
  git add -A && git commit -q -m "upstream 1.0.0" && git tag v1.0.0
  git branch custom
  edit() { awk -v t="$2" -v n="$3" 'NR == n { print t; next } { print }' "src/$1.ts" > "src/$1.new" && mv "src/$1.new" "src/$1.ts"; }
  edit alpha "alpha UPSTREAM" 5; edit gamma "gamma UPSTREAM" 5
  for n in 5 30 55; do edit beta "beta UPSTREAM $n" "$n"; done
  echo "new upstream file" > src/delta.ts
  git add -A && git commit -q -m "upstream 1.0.1" && git tag v1.0.1
  git checkout -q custom
  edit alpha "alpha CUSTOM" 5; edit gamma "gamma CUSTOM" 5; edit epsilon "epsilon CUSTOM" 7
  echo 'test("e", () => { /* ours */ })' > src/epsilon.test.ts
  for n in 5 30 55; do edit beta "beta CUSTOM $n" "$n"; done
  echo 'export const ours = 1' > src/ours-only.ts
  mkdir custom && echo v1.0.0 > custom/BASE
  git add -A && git commit -q -m "our change

Orca-Custom-Patch: test"
)
BASE_SHA="$(git -C "$src" rev-parse custom)"
UPSTREAM_SHA="$(git -C "$src" rev-parse 'v1.0.1^{commit}')"

mkdir "$tmp/bin"
cat > "$tmp/bin/claude" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
mode="$(cat "$(dirname "$0")/mode")"
cat > /dev/null
echo "$mode" >> "$(dirname "$0")/calls"
echo "$*" >> "$(dirname "$0")/args"
resolve() { seq 1 60 | sed "s/^/$1 merged line /" > "src/$1.ts"; }
case "$mode" in
  hang) # resolves one file, then never finishes: the wall clock has to stop it (no JSON is written, like a killed CLI)
    resolve alpha
    exec sleep 60 ;;
  stream-cut) # resolves one file after two model calls, then goes silent: the wall clock stops it with the transcript as the only record
    resolve alpha
    printf '%s\n' '{"type":"system","subtype":"init"}' \
      '{"type":"assistant","message":{"id":"m1","content":[{"type":"tool_use","name":"Bash"}],"usage":{"input_tokens":1000,"output_tokens":50,"cache_read_input_tokens":4000}}}' \
      '{"type":"assistant","message":{"id":"m2","content":[{"type":"text","text":"x"}],"usage":{"input_tokens":1200,"output_tokens":30,"cache_read_input_tokens":4200}}}'
    exec sleep 60 ;;
  stall-once) # goes silent after resolving one file; a second attempt resolves the other two and ends normally (the watchdog stopped the first)
    c="$(dirname "$0")/stall.count"; n=$(( $(cat "$c" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$c"
    if [ "$n" = 1 ]; then
      resolve alpha
      printf '%s\n' '{"type":"assistant","message":{"id":"m1","content":[{"type":"text","text":"x"}],"usage":{"input_tokens":1000,"output_tokens":50}}}'
      exec sleep 60
    fi
    for f in beta gamma; do resolve "$f"; done
    printf '{"type":"result","subtype":"success","is_error":false,"num_turns":4,"result":"resolved the rest","usage":{"input_tokens":2000,"output_tokens":80}}\n' ;;
  drop-gone) # asks for the one modify/delete file to be removed
    printf 'DELETE-THIS-FILE\n' > src/gone.ts
    printf '{"type":"result","subtype":"success","is_error":false,"num_turns":3,"result":"dropped","usage":{"input_tokens":10,"output_tokens":5}}\n' ;;
  sentinel-content) # writes the delete line into a file that upstream still has, resolves the others
    printf 'DELETE-THIS-FILE\n' > src/alpha.ts
    for f in beta gamma; do resolve "$f"; done
    printf '{"type":"result","subtype":"success","is_error":false,"num_turns":4,"result":"resolved","usage":{"input_tokens":10,"output_tokens":5}}\n' ;;
  repair-delete-ours) # a repair that drops a file only our branch has, with the delete marker
    printf 'DELETE-THIS-FILE\n' > src/ours-only.ts
    printf '{"type":"result","subtype":"success","is_error":false,"num_turns":5,"result":"dropped ours-only","usage":{"input_tokens":10,"output_tokens":5}}\n' ;;
  repair-delete-upstream) # a repair that tries to drop a file upstream has (it carries our edit too)
    printf 'DELETE-THIS-FILE\n' > src/epsilon.test.ts
    printf '{"type":"result","subtype":"success","is_error":false,"num_turns":5,"result":"dropped upstream file","usage":{"input_tokens":10,"output_tokens":5}}\n' ;;
  repair-broad) # the v1.4.284 case (an upstream file no customization owns), a new file, and everything a repair round must NOT keep
    echo "delta REPAIRED" >> src/delta.ts
    echo 'export const extra = 1' > src/delta-extra.ts
    mkdir -p docs; echo x > docs/new.md
    echo 'declare module "x"' > src/types.d.ts
    echo 'test("n", () => {})' > src/delta-extra.test.ts
    echo '# hidden' > src/.hidden.ts
    ln -s /etc/passwd src/link.ts
    printf 'export const a = 1\n<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> t\n' > src/marked.ts
    printf 'DELETE-THIS-FILE\n' > src/sentinel.ts
    echo '{bad' > src/bad.json
    echo '{"name":"y"}' > package.json
    echo 'x' >> config/gate.mjs; echo 'x' >> src/shared.generated.ts; echo 'x' >> src/shared.test.ts
    printf '{"type":"result","subtype":"success","is_error":false,"num_turns":5,"result":"fixed delta","usage":{"input_tokens":10,"output_tokens":5}}\n' ;;
  repair-new-edit) # a later round edits the file an earlier repair round added
    echo "extra EDITED AGAIN" >> src/delta-extra.ts
    printf '{"type":"result","subtype":"success","is_error":false,"num_turns":2,"result":"x","usage":{"input_tokens":10,"output_tokens":5}}\n' ;;
  repair-many) # more new files than a repair may keep
    mkdir -p src/gen; for i in $(seq 1 205); do echo "export const v$i = $i" > "src/gen/f$i.ts"; done
    printf '{"type":"result","subtype":"success","is_error":false,"num_turns":2,"result":"x","usage":{"input_tokens":10,"output_tokens":5}}\n' ;;
  repair-symlink) # replaces an upstream file with a symlink
    rm src/delta.ts; ln -s /etc/hosts src/delta.ts
    printf '{"type":"result","subtype":"success","is_error":false,"num_turns":2,"result":"x","usage":{"input_tokens":10,"output_tokens":5}}\n' ;;
  repair-rm) # deletes an upstream file
    rm src/delta.ts
    printf '{"type":"result","subtype":"success","is_error":false,"num_turns":2,"result":"x","usage":{"input_tokens":10,"output_tokens":5}}\n' ;;
  repair-test-weaken) # skips the failing upstream test
    echo 'test.skip("s", () => { expect(1).toBe(1) })' > src/shared.test.ts
    printf '{"type":"result","subtype":"success","is_error":false,"num_turns":2,"result":"x","usage":{"input_tokens":10,"output_tokens":5}}\n' ;;
  repair-test-update) # updates what the failing upstream test expects
    echo 'test("s", () => { expect(2).toBe(2) })' > src/shared.test.ts
    printf '{"type":"result","subtype":"success","is_error":false,"num_turns":2,"result":"x","usage":{"input_tokens":10,"output_tokens":5}}\n' ;;
  resolve-extra) # resolves the three conflicted files, and also edits an upstream file no customization owns and adds a file
    for f in alpha beta gamma; do resolve "$f"; done
    echo "delta EDITED IN A RESOLVE ROUND" >> src/delta.ts; echo 'export const n = 1' > src/new-file.ts
    printf '{"type":"result","subtype":"success","is_error":false,"num_turns":5,"result":"resolved","usage":{"input_tokens":10,"output_tokens":5}}\n' ;;
  cut) # edits nothing and runs out of turns
    printf '{"type":"result","subtype":"error_max_turns","is_error":true,"num_turns":81,"result":"","usage":{"input_tokens":10,"output_tokens":5}}\n'
    exit 1 ;;
  cut-drop) # removes one modify/delete file, then runs out of turns
    printf 'DELETE-THIS-FILE\n' > src/gone.ts
    printf '{"type":"result","subtype":"error_max_turns","is_error":true,"num_turns":81,"result":"","usage":{"input_tokens":10,"output_tokens":5}}\n'
    exit 1 ;;
  noop) # edits nothing
    printf '{"type":"result","subtype":"success","is_error":false,"num_turns":1,"result":"","usage":{"input_tokens":10,"output_tokens":5}}\n' ;;
  partial) # resolves one of the three files, then runs out of turns (exit 1, like the real CLI)
    resolve alpha
    printf '{"type":"result","subtype":"error_max_turns","is_error":true,"num_turns":71,"result":"","usage":{"input_tokens":1000000,"output_tokens":20000}}\n'
    exit 1 ;;
  rest) # resolves the two files `partial` left
    for f in beta gamma; do resolve "$f"; done
    printf '{"type":"result","subtype":"success","is_error":false,"num_turns":9,"result":"resolved","usage":{"input_tokens":10,"output_tokens":5}}\n' ;;
  resolve) # resolves the three conflicted files
    for f in alpha beta gamma; do resolve "$f"; done
    printf '{"type":"result","subtype":"success","is_error":false,"num_turns":5,"result":"resolved","usage":{"input_tokens":10,"output_tokens":5}}\n' ;;
  repair-moved) # restores a lost hunk of ours in a file that only upstream changed (the new path of a file upstream moved)
    echo "our restored hunk" >> src/delta.ts
    printf '{"type":"result","subtype":"success","is_error":false,"num_turns":6,"result":"restored","usage":{"input_tokens":10,"output_tokens":5}}\n' ;;
  repair-max-turns) # edits two files that were not conflicted, then runs out of turns (exit 1, like the real CLI)
    echo "epsilon repaired" >> src/epsilon.ts
    echo 'test("weakened", () => {})' > src/epsilon.test.ts
    printf '{"type":"result","subtype":"error_max_turns","is_error":true,"num_turns":81,"result":"","usage":{"input_tokens":1000000,"output_tokens":20000}}\n'
    exit 1 ;;
  costly) # a real-sized round of the 2026-11-21 run: 4.85M prompt tokens, 97.8% of them read from the cache, 40358 output tokens
    printf '{"type":"result","subtype":"success","is_error":false,"num_turns":126,"result":"nothing to do","usage":{"input_tokens":108282,"cache_creation_input_tokens":0,"cache_read_input_tokens":4741632,"output_tokens":40358}}\n' ;;
  lostlines) # a long report (over 6000 bytes) that ends with one LOST-LINES line per entry, one indented, one with control characters
    big="$(awk 'BEGIN { for (i = 0; i < 400; i++) printf "filler line %d of a long report\\n", i }')"
    jq -nc --arg big "$big" '{type:"result",subtype:"success",is_error:false,num_turns:3,usage:{input_tokens:10,output_tokens:5},result:($big + "\nLOST-LINES src/a.ts: restored in src/a.ts (x)\n   LOST-LINES src/b.tsx: already provided by src/b.tsx\nLOST-LINES src/c.ts: left, because y\nnot a LOST-LINES line\nLOST-LINES nocolon\n")}' ;;
  lastturn) # the real round 1 of the 2026-11-22 run: `usage` is only the last turn (1 turn), modelUsage holds the whole session
    printf '{"type":"result","subtype":"success","is_error":false,"num_turns":1,"result":"merged","usage":{"input_tokens":333,"cache_creation_input_tokens":0,"cache_read_input_tokens":22656,"output_tokens":235},"modelUsage":{"deepseek-v4.1-flash":{"inputTokens":92260,"outputTokens":47993,"cacheReadInputTokens":5733504,"cacheCreationInputTokens":0,"costUSD":4.527877}}}\n' ;;
  refused) # the API turns the call away at once (no balance): the CLI reports it in its JSON and exits 1, nothing is edited
    printf '{"type":"result","subtype":"success","is_error":true,"api_error_status":402,"num_turns":1,"result":"API Error: 402 You need positive balance to do inference.","usage":{"input_tokens":0,"output_tokens":0}}\n'
    exit 1 ;;
esac
STUB
chmod +x "$tmp/bin/claude"
export PATH="$tmp/bin:$PATH"

# round NAME MODE STUB ROUND TIER [PREV_NAME [GATES_DIR]]   (FORGE_EXTRA=lines: appended to extra-edit-files.txt between prepare and run)
round() {
  local name="$1" mode="$2" stub="$3" n="$4" tier="$5" prev="${6:-}" gates="${7:-}" repo="$tmp/$1.repo"
  git clone -q --no-hardlinks "$src" "$repo"; git -C "$repo" checkout -q custom
  printf '%s' "$stub" > "$tmp/bin/mode"
  local env_=(SYNC_OUT="$tmp/$name.out" TOOLS_DIR="$scripts" ROUND="$n" MODE="$mode" TIER="$tier" RUNNER_TEMP="$tmp/$name.runner"
    UPSTREAM_SHA="$UPSTREAM_SHA" BASE_SHA="$BASE_SHA" BASE_BRANCH=custom BRANCH="sync/test-$name" LABEL=test TAG=v1.0.1 IS_TEST=true TAG_IS_RELEASE=false)
  [ -z "$prev" ] || env_+=(PREV_DIR="$tmp/$prev.out")
  [ -z "$gates" ] || env_+=(PREV_GATES="$gates")
  mkdir -p "$tmp/$name.runner"; : > "$tmp/$name.summary"
  # An && chain: this subshell sits in an `||` list, where `set -e` is off, so a step that died would not stop the next one.
  ( cd "$repo" \
    && env "${env_[@]}" bash "$scripts/agent-round.sh" prepare > "$tmp/$name.prepare.log" 2>&1 \
    && { [ -z "${FORGE_EXTRA:-}" ] || printf '%s\n' "$FORGE_EXTRA" >> "$tmp/$name.out/extra-edit-files.txt"; } \
    && env "${env_[@]}" OCGO_API_KEY="$FAKE_KEY" bash "$scripts/agent-round.sh" run > "$tmp/$name.run.log" 2>&1 \
    && env "${env_[@]}" GITHUB_STEP_SUMMARY="$tmp/$name.summary" bash "$scripts/agent-round.sh" finish > "$tmp/$name.finish.log" 2>&1
  ) || { bad "round $name ran to the end"; sed 's/^/    /' "$tmp/$name".*.log | tail -n 30; return 1; }
  ok "round $name ran to the end"
}
facts() { jq -r "$2" "$tmp/$1.out/sync-facts.json"; }
# prepare_only NAME MODE ROUND TIER [ENV=VALUE...]: only the prompt step of a fresh round, to read the prompt a given setting produces.
prepare_only() {
  local name="$1" mode="$2" n="$3" tier="$4" repo="$tmp/$1.repo"; shift 4
  git clone -q --no-hardlinks "$src" "$repo"; git -C "$repo" checkout -q custom
  mkdir -p "$tmp/$name.runner"
  ( cd "$repo" && env "$@" SYNC_OUT="$tmp/$name.out" TOOLS_DIR="$scripts" ROUND="$n" MODE="$mode" TIER="$tier" RUNNER_TEMP="$tmp/$name.runner" \
      UPSTREAM_SHA="$UPSTREAM_SHA" BASE_SHA="$BASE_SHA" BASE_BRANCH=custom BRANCH="sync/test-$name" LABEL=test TAG=v1.0.1 IS_TEST=true TAG_IS_RELEASE=false \
      bash "$scripts/agent-round.sh" prepare > "$tmp/$name.prepare.log" 2>&1 )
}

echo "round 1 (first, flash): the hunk counts are hunks, not marker lines"
round r1 first resolve 1 flash
check "read-only shell: the prompt keeps the read-only command rule" grep -q 'Read-only git is allowed' "$tmp/r1.out/agent-prompt.txt"
check "read-only shell: no sandbox text" test -z "$(grep -F 'scratch copy' "$tmp/r1.out/agent-prompt.txt" || true)"
prepare_only r1sb first 1 flash AGENT_SANDBOX=1
check "sandbox shell: the prompt tells the agent it may run checks" grep -q 'scratch copy of the checkout' "$tmp/r1sb.out/agent-prompt.txt"
check "sandbox shell: and which ones" grep -q 'check-e2e-typecheck-ratchet.mjs' "$tmp/r1sb.out/agent-prompt.txt"
check "sandbox shell: the read-only rule is gone" test -z "$(grep -F 'You cannot and must not run installs' "$tmp/r1sb.out/agent-prompt.txt" || true)"
check "sandbox shell: the upstream sha is filled in" bash -c "grep -q 'git grep -n \"export .*<name>\" $UPSTREAM_SHA' '$tmp/r1sb.out/agent-prompt.txt'"
check "sandbox shell: no placeholder is left" test -z "$(grep -F '{{' "$tmp/r1sb.out/agent-prompt.txt" || true)"
check "conflicts.tsv: alpha 1 hunk" grep -E -q "^src/alpha.ts[[:space:]]content[[:space:]]1[[:space:]]" "$tmp/r1.out/conflicts.tsv"
check "conflicts.tsv: beta 3 hunks" grep -E -q "^src/beta.ts[[:space:]]content[[:space:]]3[[:space:]]" "$tmp/r1.out/conflicts.tsv"
check "conflicts.tsv: gamma 1 hunk" grep -E -q "^src/gamma.ts[[:space:]]content[[:space:]]1[[:space:]]" "$tmp/r1.out/conflicts.tsv"
check "facts carry the same counts" test "$(facts r1 '[.conflicts[] | select(.path | startswith("src/")) | .hunks] | join(",")')" = "1,3,1"
check "the prompt tells the model the real counts" grep -q 'src/beta.ts (content, 3 conflict hunk(s))' "$tmp/r1.out/agent-prompt.txt"
check "the prompt does not double them" test -z "$(grep -F 'src/beta.ts (content, 6' "$tmp/r1.out/agent-prompt.txt" || true)"
check "no turn cap: the plan has no turn count" jq -e 'has("max_turns") | not' "$tmp/r1.out/agent-plan.json"
check "no turn cap: the CLI is started without --max-turns" test -z "$(grep -F -e '--max-turns' "$tmp/bin/args" || true)"
check "the only cap is the 90 minute wall clock" test "$(jq -r .wall_seconds "$tmp/r1.out/agent-plan.json")" = 5400
check "round 1 resolved everything" test "$(facts r1 .unresolved)" = false
check "a successful round says ok in the job summary" grep -q 'Result: ok\.' "$tmp/r1.summary"
check "no repair edits are recorded for a first round" test "$(facts r1 '.repair_edits // [] | length')" = 0

echo "round 2 (repair, flash): wider scope, stops early with edits kept"
round r2 repair repair-max-turns 2 flash r1
check "repair on Flash: the same 90 minute wall clock" test "$(jq -r .wall_seconds "$tmp/r2.out/agent-plan.json")" = 5400
check "repair prompt: the conflicted files are not given a hunk count" test -z "$(grep -F 'conflict hunk(s)' "$tmp/r2.out/agent-prompt.txt" || true)"
check "repair prompt: the conflicted files are listed as conflicted in the merge" grep -q 'src/beta.ts (content, conflicted in the merge' "$tmp/r2.out/agent-prompt.txt"
check "repair prompt: the owned, non-conflicted file is editable" grep -q '^- src/epsilon.ts (owned by a customization)' "$tmp/r2.out/agent-prompt.txt"
# Changed on purpose (the broad repair scope, 2026-12-01): src/delta.ts is upstream's, new in v1.0.1, and no customization owns it, so a repair may edit it.
# package.json, config/gate.mjs, src/shared.generated.ts and src/shared.test.ts are upstream's too and never offered.
check "allowed-edit-files: conflicted files, owned files, and the other editable files of the release (no root file, no gate machinery, no generated file, no test)" test "$(tr '\n' ' ' < "$tmp/r2.out/allowed-edit-files.txt")" = "src/alpha.ts src/beta.ts src/delta.ts src/epsilon.test.ts src/epsilon.ts src/gamma.ts src/ours-only.ts "
check "the repair prompt states the broad scope and the new-file rule, and no longer says to edit only the listed files" bash -c "grep -q -F 'and also any other regular file of upstream' '$tmp/r2.out/agent-prompt.txt' && grep -q -F 'put the new logic in a NEW file under' '$tmp/r2.out/agent-prompt.txt' && ! grep -q -F 'Edit ONLY the files listed' '$tmp/r2.out/agent-prompt.txt' && ! grep -q -F 'do NOT split the file' '$tmp/r2.out/agent-prompt.txt'"
check "the first round keeps the strict rule and none of the broad one" bash -c "grep -q -F 'Edit ONLY the files listed' '$tmp/r1.out/agent-prompt.txt' && grep -q -F 'do NOT split the file' '$tmp/r1.out/agent-prompt.txt' && ! grep -q -F 'any other regular file of upstream' '$tmp/r1.out/agent-prompt.txt'"
check "the round record says why it stopped" test "$(facts r2 '.agent.rounds[-1].stop')" = error_max_turns
check "the round record keeps the CLI's exit code" test "$(facts r2 '.agent.rounds[-1].exit_code')" = 1
check "its edits were kept (not reverted)" grep -q 'epsilon repaired' <(git -C "$tmp/r2.repo" show "$(facts r2 .merge_sha):src/epsilon.ts")
check "the job summary explains the stop" grep -q 'Agent round 2 (repair, flash): 81 turns, exit code 1.*Result: ran out of turns; edits kept; gates decide\.' "$tmp/r2.summary"
check "facts.repair_edits lists the non-conflicted files the repair changed" test "$(facts r2 '.repair_edits | join(",")')" = "src/epsilon.test.ts,src/epsilon.ts"
check "the earlier round's record is still in the facts" test "$(facts r2 '.agent.rounds | map(.round) | join(",")')" = "1,2"

echo "round 2 (repair): the hunk-survival findings widen the edit scope to the NEW path of a moved file, and only to that"
mkdir -p "$tmp/hs-gates/gates-1-static"
jq -n '{schema: 1, mode: "sync", gates: [{id: "hunk-survival", name: "Our lines survive the merge (advisory)", status: "pass", exit_code: 0, seconds: 1, note: "", output_tail: "", warnings: ["`src/old-delta.ts` -> `src/delta.ts`: 1 of 1 significant lines we added are missing from the merged file, e.g. `x`"]}]}' > "$tmp/hs-gates/gates-1-static/gates.json"
jq -n '{checked: 1, affected: 1, files: [{old: "src/old-delta.ts", mapped: "src/delta.ts", missing: 1, total: 1, removed: false, samples: ["x"]}]}' > "$tmp/hs-gates/gates-1-static/hunk-survival.json"
round r2h repair repair-moved 2 flash r1 "$tmp/hs-gates"
check "the repair prompt offers the new path of the moved file" grep -q '^- src/delta.ts (a file of ours that lost lines in the merge' "$tmp/r2h.out/agent-prompt.txt"
check "the repair prompt shows the advisory block" grep -q 'Advisory, not a failing check: lines of ours that vanished' "$tmp/r2h.out/agent-prompt.txt"
check "the advisory asks for one LOST-LINES line per entry and says the fix may belong in another file" grep -q -F 'LOST-LINES <file>: restored in <path>' "$tmp/r2h.out/agent-prompt.txt"
check "allowed-edit-files names it, once" test "$(grep -c -x 'src/delta.ts' "$tmp/r2h.out/allowed-edit-files.txt")" = 1
check "its edit was kept (not reverted as out of scope)" grep -q 'our restored hunk' <(git -C "$tmp/r2h.repo" show "$(facts r2h .merge_sha):src/delta.ts")
check "nothing is recorded as out of scope" test "$(facts r2h '.out_of_scope // [] | length')" = 0
round r2n repair repair-moved 2 flash r1
# Changed on purpose (the broad repair scope): without the finding the same edit used to be reset as out of scope (v1.4.284: the fix of a file no
# customization owns was thrown away). It is a plain edit of an upstream file now, and the reviewer is told so.
check "without the finding, the same edit to a file no customization owns is kept (broad scope)" test "$(facts r2n '.out_of_scope // [] | join(",")')" = ""
check "...it is in the merge" grep -q 'our restored hunk' <(git -C "$tmp/r2n.repo" show "$(facts r2n .merge_sha):src/delta.ts")
check "...recorded as an edit and as an edit to an upstream file" test "$(facts r2n '[(.repair_edits | join(",")), (.repair_upstream_edits | join(","))] | join(" ")')" = "src/delta.ts src/delta.ts"
check "...while with the finding it keeps the kind moved: it is not counted as an upstream-only edit" test "$(facts r2h '(.repair_upstream_edits // []) | length')" = 0
check "the kind of src/delta.ts is release without the finding and moved with it" test "$(grep -c -x -F -e "$(printf 'release\tsrc/delta.ts')" "$tmp/r2n.out/allowed-edit-files.tsv")$(grep -c -x -F -e "$(printf 'moved\tsrc/delta.ts')" "$tmp/r2h.out/allowed-edit-files.tsv")" = 11

echo "round 2 (repair): the whole broad scope in one round: what stays, what is reset, what is removed"
round rb repair repair-broad 2 flash r1
rb_tree="$(facts rb .merge_sha)"
check "the edit to an upstream file no customization owns stays" grep -q 'delta REPAIRED' <(git -C "$tmp/rb.repo" show "$rb_tree:src/delta.ts")
check "it is recorded as a repair edit and as an edit to an upstream file" test "$(facts rb '[(.repair_edits | join(",")), (.repair_upstream_edits | join(","))] | join(" ")')" = "src/delta.ts src/delta.ts"
check "a new file under src/ stays, is in the merge and is recorded" bash -c "git -C '$tmp/rb.repo' show '$rb_tree:src/delta-extra.ts' | grep -q 'extra = 1' && test \"\$(jq -c .repair_new_files '$tmp/rb.out/sync-facts.json')\" = '[\"src/delta-extra.ts\"]'"
check "the reviewer gets a caveat that names the new file" test "$(facts rb '.caveats | map(select(contains("added 1 new file(s) under src/") and contains("src/delta-extra.ts"))) | length')" = 1
check "a new file outside src/, a type declaration, a test, a dot file and a symlink are removed and reported" test "$(facts rb '.out_of_scope | sort | join(",")')" = "config/gate.mjs,docs/new.md,package.json,src/.hidden.ts,src/delta-extra.test.ts,src/link.ts,src/shared.generated.ts,src/shared.test.ts,src/types.d.ts"
check "a new file with conflict markers, only the delete marker or invalid JSON is removed, each with a caveat" test "$(facts rb '[.caveats[] | select(contains("held conflict markers, only the delete marker or invalid JSON"))] | length')" = 3
check "none of them is in the merge" test -z "$(git -C "$tmp/rb.repo" ls-tree -r --name-only "$rb_tree" | grep -E 'docs/new.md|types.d.ts|delta-extra.test|\.hidden|link.ts|marked.ts|sentinel.ts|bad.json' || true)"
check "the denied upstream files are as they were (the edits to them were reset)" bash -c "test \"\$(git -C '$tmp/rb.repo' show '$rb_tree:package.json')\" = '{\"name\":\"x\"}' && ! git -C '$tmp/rb.repo' show '$rb_tree:config/gate.mjs' | grep -q '^x$' && ! git -C '$tmp/rb.repo' show '$rb_tree:src/shared.generated.ts' | grep -q '^x$' && ! git -C '$tmp/rb.repo' show '$rb_tree:src/shared.test.ts' | grep -q '^x$'"
check "nothing the model made is left in the work tree" test -z "$(git -C "$tmp/rb.repo" status --porcelain)"
check "the gates' scope grows by what the round edited and added" bash -c "grep -q -x src/delta.ts '$tmp/rb.out/our-files.txt' && grep -q -x src/delta-extra.ts '$tmp/rb.out/our-files.txt'"
round rn repair repair-new-edit 3 flash rb
check "the file an earlier repair round added is in the next round's list, as kind new" test "$(grep -c -x -F "new$(printf '\t')src/delta-extra.ts" "$tmp/rn.out/allowed-edit-files.tsv")" = 1
check "a later repair round may edit the file an earlier one added, and it stays" grep -q 'extra EDITED AGAIN' <(git -C "$tmp/rn.repo" show "$(facts rn .merge_sha):src/delta-extra.ts")
check "...recorded with the earlier edits (the lists are kept across rounds)" test "$(facts rn '[(.repair_edits | join(",")), (.repair_new_files | join(","))] | join(" ")')" = "src/delta-extra.ts,src/delta.ts src/delta-extra.ts"
round rm repair repair-many 2 flash r1
check "at most 200 new files stay" test "$(facts rm '.repair_new_files | length')" = 200
check "the others are removed and reported" test "$(facts rm '.out_of_scope | length')" = 5
round rs repair repair-symlink 2 flash r1
check "an upstream file replaced by a symlink is put back" test "$(git -C "$tmp/rs.repo" ls-tree "$(facts rs .merge_sha)" -- src/delta.ts | cut -c1-6)" = 100644
check "...with a caveat" test "$(facts rs '.caveats | map(select(contains("src/delta.ts left it missing, a symlink"))) | length')" = 1
round rr repair repair-rm 2 flash r1
check "an upstream file a repair deleted is put back" test -n "$(git -C "$tmp/rr.repo" ls-tree "$(facts rr .merge_sha)" -- src/delta.ts)"

echo "round 2 (repair): an upstream test that failed in the previous unit check may be updated, not weakened"
mkdir -p "$tmp/ft-gates/gates-1-static/logs"
jq -n '{schema: 1, gates: [{id: "unit", status: "fail", exit_code: 1, output_tail: ""}]}' > "$tmp/ft-gates/gates-1-static/gates.json"
printf ' FAIL  src/shared.test.ts > s\n FAIL  src/not-there.test.ts > s\n Test Files  1 failed (1)\n' > "$tmp/ft-gates/gates-1-static/logs/unit.log"
round ft1 repair repair-test-update 2 flash r1 "$tmp/ft-gates"
check "the failing test is editable, as kind failing-test" grep -q -x -F "$(printf 'failing-test\tsrc/shared.test.ts')" "$tmp/ft1.out/allowed-edit-files.tsv"
check "the prompt lists it and the list is also written to a file" bash -c "grep -q '^- src/shared.test.ts (a test that failed' '$tmp/ft1.out/agent-prompt.txt' && grep -q '^- src/shared.test.ts ' '$tmp/ft1.out/files-you-may-edit.txt'"
check "the stop check gets the red unit test files that exist" test "$(cat "$tmp/ft1.out/stop-check-unit-tests.txt")" = "src/shared.test.ts"
check "an update that keeps the assertions stays, and the reviewer is told" bash -c "git -C '$tmp/ft1.repo' show '$(facts ft1 .merge_sha):src/shared.test.ts' | grep -q 'expect(2)' && jq -e '.caveats | map(select(contains(\"edited src/shared.test.ts, a test of upstream\"))) | length == 1' '$tmp/ft1.out/sync-facts.json'"
round ft2 repair repair-test-weaken 2 flash r1 "$tmp/ft-gates"
check "an added .skip is reverted with a caveat" bash -c "git -C '$tmp/ft2.repo' show '$(facts ft2 .merge_sha):src/shared.test.ts' | grep -q '^test(' && jq -e '.caveats | map(select(contains(\"failing test src/shared.test.ts was reverted: it adds a way not to run a test\"))) | length == 1' '$tmp/ft2.out/sync-facts.json'"

echo "test_weakened: the shortcuts it refuses and the updates it keeps"
eval "$(sed -n '/^test_weakened()/,/^}/p' "$scripts/sync-merge.sh")"
tw="$tmp/tw"; git init -q "$tw"
tw_base=("it('a', () => { expect(f()).toBe(1) })" "it('b', () => { checkRow(g) })" "it.skipIf(isWin)('c', () => { expect(h()).toEqual([2]) })")
printf '%s\n' "${tw_base[@]}" > "$tw/a.test.ts"
git -C "$tw" add a.test.ts; git -C "$tw" commit -q -m base
# tw_case WANT INDEX NEW_LINE: the base file with one line replaced; WANT is a part of the reason, empty when the edit may stay.
tw_case() {
  local want="$1" n="$2" line="$3" got
  local -a l=("${tw_base[@]}")
  l[n]="$line"
  printf '%s\n' "${l[@]}" > "$tw/a.test.ts"
  got="$(cd "$tw" && test_weakened a.test.ts)"
  if [ -z "$want" ]; then check "kept: ${line:-(line removed)} $got" test -z "$got"; else check "refused ($want): ${line:-(line removed)}" grep -qF -- "$want" <<<"$got"; fi
}
tw_case "test option" 0 "it('a', { skip: true }, () => { expect(f()).toBe(1) })"
tw_case "test option" 0 "it('a', { retry: 2, only: true }, () => { expect(f()).toBe(1) })"
tw_case "not to run a test" 0 "it('a', (ctx) => { ctx.skip(); expect(f()).toBe(1) })"
tw_case "not to run a test" 0 "it('a', ({ skip }) => { skip(); expect(f()).toBe(1) })"
tw_case "fewer test declarations" 1 ""
tw_case "fewer matcher calls" 0 "it('a', () => { expect(f()) })"
tw_case "fewer expect( or assert calls" 0 "it('a', () => { f() }) // expect(f()).toBe(1)"
tw_case "early return" 0 "it('a', () => { return; expect(f()).toBe(1) })"
tw_case "empty catch" 0 "it('a', () => { try { expect(f()).toBe(1) } catch {} })"
tw_case "hardly checks" 0 "it('a', () => { expect(f()).toBeTruthy() })"
tw_case "hardly checks" 0 "it('a', () => { expect(1).toBe(1) })"
tw_case "when a test is skipped" 2 "it.skipIf(true)('c', () => { expect(h()).toEqual([2]) })"
tw_case "" 0 "it('a', () => { expect(f()).toBe(7) })"
tw_case "" 2 "it.skipIf(isWin)('c, renamed', () => { expect(h()).toEqual([3]) })"
tw_case "" 1 "it('b', () => { checkRow(g, 'src/**/*.ts', { skip: false }) }); it('d', () => { expect(/x/.test(s)).toBe(true) })"

echo "round 1 (first): a resolve round keeps its narrow scope: no upstream file, no new file"
round rx first resolve-extra 1 flash
check "the edit to an upstream file no customization owns is reset in a resolve round" test -z "$(git -C "$tmp/rx.repo" show "$(facts rx .merge_sha):src/delta.ts" | grep -F 'EDITED IN A RESOLVE ROUND' || true)"
check "the new file is removed, and both are reported" test "$(facts rx '.out_of_scope | sort | join(",")')" = "src/delta.ts,src/new-file.ts"
check "nothing is recorded as a repair edit or as a new file" test "$(facts rx '[(.repair_edits // []), (.repair_new_files // [])] | add | length')" = 0
check "a resolve round's list is exactly the conflicted files" test "$(tr '\n' ' ' < "$tmp/rx.out/allowed-edit-files.txt")" = "src/alpha.ts src/beta.ts src/gamma.ts "

echo "round 2 (repair): finish checks every extra edit path against the new release again (the list comes from an untrusted artifact)"
FORGE_EXTRA="$(printf 'src/not-in-release.ts\n../outside.ts\nCLAUDE.md\nsrc')" round r2x repair repair-moved 2 flash r1 "$tmp/hs-gates"
check "a path that is not a file of the new release is not made editable" test -z "$(grep -E 'not-in-release|outside|CLAUDE|^src$' "$tmp/r2x.out/allowed-edit-files.txt" || true)"
check "...while the real one still is" test "$(grep -c -x 'src/delta.ts' "$tmp/r2x.out/allowed-edit-files.txt")" = 1
check "finish says which path it ignored" grep -q -F 'ignoring src/not-in-release.ts in extra-edit-files.txt' "$tmp/r2x.finish.log"

echo "round 2 (repair): the delete marker removes a file only our branch has, and is reverted on a file upstream has"
round rd1 repair repair-delete-ours 2 flash r1
check "marker on a fork-only file: the file is gone from the candidate" test -z "$(git -C "$tmp/rd1.repo" ls-tree -r --name-only "$(facts rd1 .merge_sha)" -- src/ours-only.ts)"
check "marker on a fork-only file: the deletion is recorded in the facts" test "$(facts rd1 '.repair_deleted | join(",")')" = "src/ours-only.ts"
check "marker on a fork-only file: it is not listed as an edit that stays" test "$(facts rd1 '(.repair_edits // []) | index("src/ours-only.ts")')" = null
check "marker on a fork-only file: the reviewer is told" test "$(facts rd1 '.caveats | map(select(contains("deleted src/ours-only.ts in a repair round"))) | length')" = 1
round rd2 repair repair-delete-upstream 2 flash r1
check "marker on a file upstream has: our version is back" grep -q 'ours' <(git -C "$tmp/rd2.repo" show "$(facts rd2 .merge_sha):src/epsilon.test.ts")
check "marker on a file upstream has: no deletion is recorded" test "$(facts rd2 '(.repair_deleted // []) | length')" = 0
check "marker on a file upstream has: the reviewer is told it was reverted" test "$(facts rd2 '.caveats | map(select(contains("src/epsilon.test.ts, a file upstream has"))) | length')" = 1

echo "every mode and tier gets the same wall clock and no turn count"
round r2f repair repair-max-turns 2 flash r1
check "repair on Flash: 90 minutes" test "$(jq -r .wall_seconds "$tmp/r2f.out/agent-plan.json")" = 5400
round r3r retry resolve 3 flash r2
check "retry on round 3: 90 minutes, no turn count" bash -c "test \"\$(jq -r .wall_seconds '$tmp/r3r.out/agent-plan.json')\" = 5400 && jq -e 'has(\"max_turns\") | not' '$tmp/r3r.out/agent-plan.json'"

echo "round 2 (retry) after round 1's job crashed: a fresh merge, no previous round to show"
round r2c retry resolve 2 flash
check "crash retry: the prompt says no earlier round left a candidate" grep -qF '(no check output: no earlier round left a candidate, so this round starts again from the merge)' "$tmp/r2c.out/agent-prompt.txt"
check "crash retry: no empty 'left these files unresolved' list" test -z "$(grep -F 'left these files unresolved' "$tmp/r2c.out/agent-prompt.txt" || true)"
check "crash retry: the conflicted files are offered with their hunk counts" grep -q 'src/beta.ts (content, 3 conflict hunk(s))' "$tmp/r2c.out/agent-prompt.txt"
check "crash retry: it resolved the merge" test "$(facts r2c .unresolved)" = false
check "crash retry: only its own round is in the record" test "$(facts r2c '.agent.rounds | map("\(.round):\(.mode)") | join(",")')" = "2:retry"

echo "round 1 stops early with two of three files left: round 2 CONTINUES that candidate, it does not start the merge again"
round p1 first partial 1 flash
check "the partly resolved round names the two files left" test "$(facts p1 '.unresolved_files | join(",")')" = "src/beta.ts,src/gamma.ts"
check "and is unresolved" test "$(facts p1 .unresolved)" = true
round p2 repair rest 2 flash p1
check "continue: the prompt offers the two files that still hold markers" bash -c "grep -q 'src/beta.ts (content, still holds conflict markers)' '$tmp/p2.out/agent-prompt.txt' && grep -q 'src/gamma.ts (content, still holds conflict markers)' '$tmp/p2.out/agent-prompt.txt'"
check "continue: the prompt does not offer the resolved file or the owned ones" test -z "$(grep -E 'src/alpha.ts|src/epsilon|owned by a customization' "$tmp/p2.out/agent-prompt.txt" || true)"
check "continue: the prompt is the resume situation, not the 'no markers' repair one" bash -c "grep -q 'stopped before it finished: some conflicted files are resolved' '$tmp/p2.out/agent-prompt.txt' && ! grep -q 'there are no conflict markers to find' '$tmp/p2.out/agent-prompt.txt'"
check "continue: the prompt carries the repair scope rule, like the enforcement and the stop check (one scope, not a strict prompt over a broad list)" bash -c "grep -q -F 'any other regular file of upstream' '$tmp/p2.out/agent-prompt.txt' && ! grep -q -F 'Edit ONLY the files listed' '$tmp/p2.out/agent-prompt.txt'"
check "continue: the stop check's list and the list finish enforces name the same files, release files included" bash -c "test \"\$(cut -f2 '$tmp/p2.out/stop-check-files.tsv' | LC_ALL=C sort -u | tr '\n' ' ')\" = \"\$(LC_ALL=C sort -u '$tmp/p2.out/allowed-edit-files.txt' | tr '\n' ' ')\" && grep -q '^release' '$tmp/p2.out/stop-check-files.tsv'"
check "continue: it finished the merge" test "$(facts p2 .unresolved)" = false
check "continue: round 1's resolution of alpha survived" grep -q 'alpha merged line 7' <(git -C "$tmp/p2.repo" show "$(facts p2 .merge_sha):src/alpha.ts")
check "continue: the UNRESOLVED-MERGE.txt of the earlier candidate is gone" test -z "$(git -C "$tmp/p2.repo" ls-tree --name-only "$(facts p2 .merge_sha)" -- custom/UNRESOLVED-MERGE.txt)"
check "continue: both rounds are in the record" test "$(facts p2 '.agent.rounds | map(.round) | join(",")')" = "1,2"
round p3 repair rest 3 flash p1

echo "a release that conflicts in many files gets room for them (a cap of 70 turns stopped v1.4.261 at 16 of its 22 model files)"
many="$tmp/many"
git init -q -b main "$many"
(
  cd "$many"
  mkdir src
  for i in $(seq 1 14); do seq 1 20 | sed "s/^/f$i line /" > "src/f$i.ts"; done
  git add -A && git commit -q -m "upstream 1.0.0" && git tag v1.0.0
  git branch custom
  edit() { awk -v t="$2" -v n="$3" 'NR == n { print t; next } { print }' "src/$1.ts" > "src/$1.new" && mv "src/$1.new" "src/$1.ts"; }
  for i in $(seq 1 14); do edit "f$i" "f$i UPSTREAM" 5; done
  git add -A && git commit -q -m "upstream 1.0.1" && git tag v1.0.1
  git checkout -q custom
  for i in $(seq 1 14); do edit "f$i" "f$i CUSTOM" 5; done
  mkdir custom && echo v1.0.0 > custom/BASE
  git add -A && git commit -q -m "our change

Orca-Custom-Patch: test"
)
src_saved="$src"; base_saved="$BASE_SHA"; up_saved="$UPSTREAM_SHA"
src="$many"; BASE_SHA="$(git -C "$many" rev-parse custom)"; UPSTREAM_SHA="$(git -C "$many" rev-parse 'v1.0.1^{commit}')"
round m1 first noop 1 flash
check "14 conflicted files: still no turn count, still 90 minutes" bash -c "jq -e 'has(\"max_turns\") | not' '$tmp/m1.out/agent-plan.json' && test \"\$(jq -r .wall_seconds '$tmp/m1.out/agent-plan.json')\" = 5400"
check "14 conflicted files: all 14 are offered to the model" test "$(jq -r .files "$tmp/m1.out/agent-plan.json")" = 14

echo "a modify/delete conflict is the agent's decision: it keeps the file or drops it, nobody has to step in"
gone="$tmp/gone"
git init -q -b main "$gone"
(
  cd "$gone"
  mkdir src
  seq 1 20 | sed "s/^/gone line /" > src/gone.ts
  seq 1 20 | sed "s/^/changed line /" > src/changed.ts
  git add -A && git commit -q -m "upstream 1.0.0" && git tag v1.0.0
  git branch custom
  git rm -q src/gone.ts
  sed -i.bak '5s/.*/changed UPSTREAM/' src/changed.ts && rm -f src/changed.ts.bak
  git add -A && git commit -q -m "upstream 1.0.1" && git tag v1.0.1
  git checkout -q custom
  sed -i.bak '5s/.*/gone CUSTOM/' src/gone.ts && rm -f src/gone.ts.bak
  git rm -q src/changed.ts
  mkdir custom && echo v1.0.0 > custom/BASE
  git add -A && git commit -q -m "our change

Orca-Custom-Patch: test"
)
src="$gone"; BASE_SHA="$(git -C "$gone" rev-parse custom)"; UPSTREAM_SHA="$(git -C "$gone" rev-parse 'v1.0.1^{commit}')"
calls_before="$(wc -l < "$tmp/bin/calls" | tr -d ' ')"
round d1 first noop 1 flash
check "the model is asked to decide (the plan does not skip)" test "$(jq -r .skip "$tmp/d1.out/agent-plan.json")" = false
check "the model was started" test "$(wc -l < "$tmp/bin/calls" | tr -d ' ')" -gt "$calls_before"
check "the prompt lists the file with what each side did" grep -q 'src/gone.ts (deleted-by-them: upstream deleted or moved it' "$tmp/d1.out/agent-prompt.txt"
check "the file is not under 'NOT YOURS'" test -z "$(grep -F 'NOT YOURS' "$tmp/d1.out/agent-prompt.txt" || true)"
check "a file the model left untouched is kept: the merge is resolved" test "$(facts d1 .unresolved)" = false
check "kept: our version is in the merge" grep -q 'gone CUSTOM' <(git -C "$tmp/d1.repo" show "$(facts d1 .merge_sha):src/gone.ts")
check "the decision is recorded" test "$(facts d1 '.conflicts[] | select(.path == "src/gone.ts") | .decision')" = kept
round d2 first drop-gone 1 flash
check "a file the model replaced with the delete line is removed from the merge" test -z "$(git -C "$tmp/d2.repo" ls-tree --name-only "$(facts d2 .merge_sha)" -- src/gone.ts)"
check "dropped: the merge is resolved" test "$(facts d2 .unresolved)" = false
check "dropped: the decision is recorded" test "$(facts d2 '.conflicts[] | select(.path == "src/gone.ts") | .decision')" = deleted
check "dropped: the resolution is the agent's" test "$(facts d2 '.conflicts[] | select(.path == "src/gone.ts") | .resolution')" = agent

round cut1 first cut 1 flash
check "a round cut short: a file it left alone stays open, on either side of the merge" test "$(facts cut1 '.unresolved_files | sort | join(",")')" = src/changed.ts,src/gone.ts
round cut2 first cut-drop 1 flash
check "a round cut short: the file it changed is decided, the other stays open" test "$(facts cut2 '.unresolved_files | join(",")')|$(facts cut2 '.conflicts[] | select(.path == "src/gone.ts") | .decision')" = "src/changed.ts|deleted"
round cut3 repair cut 2 flash d2
check "a later round cut short keeps the decisions made before it" test "$(facts cut3 .unresolved)" = false

echo "a conflict of an unusual kind (a rename conflict, a file git placed after a move) is the model's too: no human step is left"
cp -R "$tmp/d1.out" "$tmp/d3.out"
jq '.unresolved = true | .unresolved_files = ["src/gone.ts"] | .conflicts |= map(.kind = "other")' "$tmp/d1.out/sync-facts.json" > "$tmp/d3.out/sync-facts.json"
calls_before="$(wc -l < "$tmp/bin/calls" | tr -d ' ')"
round d4 repair noop 2 flash d3
check "the plan does not skip" test "$(jq -r .skip "$tmp/d4.out/agent-plan.json")" = false
check "the model was started" test "$(wc -l < "$tmp/bin/calls" | tr -d ' ')" -gt "$calls_before"
check "the prompt offers the file with its kind and says it has no markers" grep -q 'src/gone.ts (other, no markers, still undecided' "$tmp/d4.out/agent-prompt.txt"
check "the prompt tells the model to decide every kind and to pick its own recommendation" grep -q "pick the side YOU recommend" "$tmp/d4.out/agent-prompt.txt"
check "nothing is fenced off as NOT YOURS" test -z "$(grep -F 'NOT YOURS' "$tmp/d4.out/agent-prompt.txt" || true)"
check "a file of that kind the model left untouched is kept: the merge is resolved" test "$(facts d4 .unresolved)" = false
check "the decision is recorded as kept" test "$(facts d4 '.conflicts[] | select(.path == "src/gone.ts") | .decision')" = kept
check "the resolution is the agent's" test "$(facts d4 '.conflicts[] | select(.path == "src/gone.ts") | .resolution')" = agent
src="$src_saved"; BASE_SHA="$base_saved"; UPSTREAM_SHA="$up_saved"

echo "the delete line is honoured only for a file without markers, never for a content conflict"
round s1 first sentinel-content 1 flash
check "the delete line in a file upstream still has leaves it unresolved" test "$(facts s1 '.unresolved_files | join(",")')" = "src/alpha.ts"
check "the other two files were resolved" test "$(facts s1 '[.conflicts[] | select(.resolution == "agent")] | length')" = 2

echo "the wall clock is the cap: a round that never finishes is killed, keeps its edits, and the next round continues them"
if command -v timeout >/dev/null 2>&1; then
  export AGENT_WALL_SECONDS=2
  round w1 first hang 1 flash
  unset AGENT_WALL_SECONDS
  check "killed by the clock: exit code 124 is recorded" test "$(facts w1 '.agent.rounds[-1].exit_code')" = 124
  check "killed by the clock: the job summary names the wall clock" grep -q 'Result: hit the wall-clock limit; edits kept; gates decide\.' "$tmp/w1.summary"
  check "killed by the clock: the edit it made was kept" grep -q 'alpha merged line 7' <(git -C "$tmp/w1.repo" show "$(facts w1 .merge_sha):src/alpha.ts")
  check "killed by the clock: the merge is unresolved with the two files left" test "$(facts w1 '.unresolved_files | join(",")')" = "src/beta.ts,src/gamma.ts"
  round w2 repair rest 2 flash w1
  check "the round after the clock finished the merge" test "$(facts w2 .unresolved)" = false
else
  echo "skip: no timeout command on this machine, the wall clock test needs it"
fi

echo "the transcript and the watchdog, through finish: a CLI the clock cut off, and one that went silent"
if command -v timeout >/dev/null 2>&1; then
  export AGENT_WALL_SECONDS=3
  round sc1 first stream-cut 1 flash
  unset AGENT_WALL_SECONDS
  check "cut by the clock after two model calls: the round record is partial, with the turns, not 0 turns" test "$(facts sc1 '.agent.rounds[-1] | [.partial, .turns, .exit_code, .output_parsed] | map(tostring) | join(" ")')" = "true 2 124 true"
  check "cut by the clock: the tokens are the lower bound from the transcript (1000+1200 in, 4000+4200 cached, 50+30 out)" test "$(facts sc1 '.agent.rounds[-1] | [.input_tokens, .cached_tokens, .output_tokens] | map(tostring) | join(" ")')" = "10400 8200 80"
  check "cut by the clock: the job summary says how long it was silent, not just that the clock ran out" grep -q -E 'Result: hit the wall-clock limit after the last output at [0-9]+s of the run, silent for the final [0-9]+s; edits kept; gates decide\.' "$tmp/sc1.summary"
  check "cut by the clock: the job summary says the numbers are a lower bound" grep -q 'a lower bound, rebuilt from the transcript' "$tmp/sc1.summary"
  check "cut by the clock: the transcript is in the round's directory" grep -q '"id":"m2"' "$tmp/sc1.out/agent-transcript.jsonl"
  check "cut by the clock: the edit it made was kept" grep -q 'alpha merged line 7' <(git -C "$tmp/sc1.repo" show "$(facts sc1 .merge_sha):src/alpha.ts")
  rm -f "$tmp/bin/stall.count"
  export AGENT_STALL_SECONDS=3
  round sc2 first stall-once 1 flash
  unset AGENT_STALL_SECONDS
  check "stalled once: the second attempt finished the merge in the same round" test "$(facts sc2 .unresolved)" = false
  check "stalled once: the record says stalled, restarted, two attempts, and the round ended normally" test "$(facts sc2 '.agent.rounds[-1] | [.stalled, .restarted, .attempts, .exit_code, .partial] | map(tostring) | join(" ")')" = "true true 2 0 false"
  check "stalled once: the first attempt's resolution of alpha survived the restart" grep -q 'alpha merged line 7' <(git -C "$tmp/sc2.repo" show "$(facts sc2 .merge_sha):src/alpha.ts")
  check "stalled once: the turns of both attempts are added (4 + 1)" test "$(facts sc2 '.agent.rounds[-1].turns')" = 5
  check "stalled once: the job summary says the model went silent once and was restarted" grep -q 'The model went silent for [0-9]*s once and was restarted in the same round' "$tmp/sc2.summary"
  rm -f "$tmp/bin/stall.count"
  export AGENT_STALL_SECONDS=3 AGENT_STALL_RESTART_MIN_SECONDS=999999
  round sc3 first stall-once 1 flash
  unset AGENT_STALL_SECONDS AGENT_STALL_RESTART_MIN_SECONDS
  check "stalled with no room to restart: exit 125, not restarted, the edit kept, the merge unresolved" test "$(facts sc3 '.agent.rounds[-1] | [.exit_code, .stalled, .restarted, .attempts] | map(tostring) | join(" ")')-$(facts sc3 .unresolved)" = "125 true false 1-true"
  check "stalled with no room to restart: the job summary says so" grep -q -E 'Result: stalled: no output for [0-9]+s, stopped by the watchdog \(too little wall clock was left to restart\); edits kept; gates decide\.' "$tmp/sc3.summary"
else
  echo "skip: no timeout command on this machine, these tests need it"
fi

echo "the model API refuses the call (no balance): the round records the status and says why, in words of its own"
round f1 first refused 1 flash
check "refused: the HTTP status is in the facts" test "$(facts f1 '.agent.rounds[-1].api_status')" = 402
check "refused: nothing is resolved" test "$(facts f1 .unresolved)" = true
check "refused: the job summary names the refusal" grep -q 'Result: ended: the model API refused the call (HTTP 402)' "$tmp/f1.summary"
check "refused: an error annotation says what to fix" grep -q -F '::error title=Model API refused the call::Round 1: HTTP 402. The OCGO account has no balance or quota left' "$tmp/f1.finish.log"
check "refused: the API's own text is not echoed into a workflow command" test -z "$(grep -F 'positive balance' "$tmp/f1.finish.log" || true)"
check "an ordinary round records no refusal" test "$(facts r1 '.agent.rounds[-1].api_status')" = 0

echo "what a round costs: cached input at the cached price, at the built-in prices of the model"
round c1 first costly 1 flash
check "cost: the cached tokens are recorded" test "$(facts c1 '.agent.rounds[-1].cached_tokens')" = 4741632
check "cost: the prompt tokens are all of them" test "$(facts c1 '.agent.rounds[-1].input_tokens')" = 4849914
check "cost: Flash is priced at the built-in rates (per million: 0.12 in, 0.0024 cached, 0.48 out)" test "$(facts c1 '[.agent.rounds[-1] | .price_in, .price_cached, .price_out] | join(" ")')" = "0.12 0.0024 0.48"
check "cost: the price source is the built-in table" test "$(facts c1 '.agent.rounds[-1].price_source')" = table
check "cost: about 4 cents, not the 60 cents of pricing every cached token in full" test "$(facts c1 '.agent.rounds[-1].estimated_cost_usd')" = 0.0437
check "cost: the job summary shows it in bold with its basis" grep -q -F '**estimated $0.0437** (4849914 prompt tokens, 4741632 of them cached; 40358 output; per million tokens $0.12 in, $0.0024 cached, $0.48 out; prices: table)' "$tmp/c1.summary"
check "cost: and the job log has a line for it" grep -q -F 'model cost of round 1: $0.0437' "$tmp/c1.finish.log"
round ll first lostlines 1 flash
check "lost-lines: the stored report is cut but the LOST-LINES lines come from the full output" test "$(facts ll '[(.agent.rounds[-1].report | length > 5000), (.agent.rounds[-1].report | contains("LOST-LINES") | not)] | all')" = true
check "lost-lines: three lines are kept, in order, indentation removed" test "$(facts ll '.agent.rounds[-1].lost_lines | join("|")')" = "LOST-LINES src/a.ts: restored in src/a.ts (x)|LOST-LINES src/b.tsx: already provided by src/b.tsx|LOST-LINES src/c.ts: left, because y"
check "lost-lines: an ordinary round records an empty list" test "$(facts r1 '.agent.rounds[-1].lost_lines | length')" = 0
round c4 first lastturn 1 flash
check "cost: when usage is only the last turn the whole session is read from modelUsage (5825764 prompt tokens, 5733504 cached)" test "$(facts c4 '.agent.rounds[-1] | [.input_tokens, .cached_tokens, .output_tokens] | join(" ")')" = "5825764 5733504 47993"
check "cost: and priced at 5 cents, not the 0.02 cents of one turn" test "$(facts c4 '.agent.rounds[-1].estimated_cost_usd')" = 0.0479
prepare_only nopro first 3 pro || true
check "the Pro tier is refused, so no sync can reach that model" grep -q 'TIER must be flash' "$tmp/nopro.prepare.log"
check "no Pro model name is left in the round script (the opus alias used to map to it)" test -z "$(grep -F 'Pro-0813' "$scripts/agent-round.sh" || true)"
check "the round script names no model of the former route" test -z "$(grep -i -E 'deepinfra|Ling-3|deepseek-ai|Flash-1017' "$scripts/agent-round.sh" || true)"
check "the plan names the model the account serves" test "$(facts c1 '.agent.rounds[-1].model')" = deepseek-v4.1-flash
check "cost: and a round with a refused call costs nothing and looks nothing up" test "$(facts f1 '.agent.rounds[-1].estimated_cost_usd')" = 0.0000

exit "$([ "$fails" -eq 0 ] && echo 0 || echo 1)"
