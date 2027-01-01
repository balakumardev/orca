#!/usr/bin/env bash
# Test for the unit-gate baseline (custom/scripts/unit-baseline.sh and gate_unit in run-gates.sh).
# Run: bash custom/scripts/test/test-unit-gate-baseline.sh      (needs git, jq, perl; no vitest, no pnpm, no network)
#
# Part 1 feeds unit_baseline_decide the REAL log of the red unit gate of the v1.4.269 sync (fixtures/unit-baseline-real.txt: an upstream
# test of the URL parser that the runner's Node release fails, 1 failed test of 4434) and synthetic variants of it.
# Part 1b feeds unit_suite_decide (unit-flake.sh) the REAL log of pull request 45's unit-related gate (fixtures/unit-failed-suites-real.txt:
# three test files that did not load, `window.addEventListener is not a function`, plus one failed upstream test) and variants of it.
# Part 2 runs the real run-gates.sh (`--only unit`) in a scratch git repository that has an upstream release tag, with a stub `pnpm`: the
# stub replays the log of the first run, and for the run on the pristine release (a git worktree of the tag) it writes a vitest json report
# from $UP_FAILED. That proves the wiring: the gate passes only when every failed test is outside our scope and fails the same way on the
# pristine release; everything else stays red; the worktree is gone afterwards.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
scripts="$(cd "$here/.." && pwd)"
real="$here/fixtures/unit-baseline-real.txt"
suitesreal="$here/fixtures/unit-failed-suites-real.txt"
combined="$here/fixtures/unit-failed-plus-unhandled-real.txt"
ORIGIN="src/shared/git/branches/git-branch-cleanup-real-git.test.ts"
for tool in git jq perl; do command -v "$tool" >/dev/null 2>&1 || { echo "missing tool: $tool"; exit 2; }; done
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid
unset GITHUB_OUTPUT GITHUB_STEP_SUMMARY

# shellcheck source=../lib.sh
. "$scripts/lib.sh"
# shellcheck source=../unit-baseline.sh
. "$scripts/unit-baseline.sh"
# shellcheck source=../unit-flake.sh
. "$scripts/unit-flake.sh"

fails=0
ok() { printf 'ok   %s\n' "$1"; }
bad() { printf 'FAIL %s\n' "$1"; fails=$((fails + 1)); }

FILE='src/shared/bots/bot-mcp-apps.test.ts'
NAME='botMcpAppHost refuses userinfo, other schemes, bad IDNA, bad ports and non-hosts'
: > "$tmp/scope-empty.txt"
printf 'src/mine/mine.test.ts\n' > "$tmp/scope-ours.txt"

# decide NAME LOG WANT [SCOPE_FILE...]: WANT is "check" (then the one failed test of the real log) or "keep-red: <reason substring>"
decide() {
  local name="$1" log="$2" want="$3" out; shift 3
  out="$(unit_baseline_decide "$log" "$@")"
  case "$want" in
    check) if [ "$out" = "$(printf 'check\n%s\t%s' "$FILE" "$NAME")" ]; then ok "$name"; else bad "$name: got [$out]"; fi ;;
    check\ *) if [ "$out" = "$(printf 'check\n%s' "${want#check }")" ]; then ok "$name"; else bad "$name: got [$out], want [$want]"; fi ;;
    *) if [[ "$out" == "keep-red: "*"${want#keep-red: }"* ]]; then ok "$name"; else bad "$name: got [$out], want [$want]"; fi ;;
  esac
}

# ---- part 1: the decision ------------------------------------------------------------------------------------------
decide "the real log, the file is not ours: check that one test on upstream" "$real" check "$tmp/scope-empty.txt" "$tmp/scope-ours.txt"
decide "no scope file at all is the same" "$real" check

printf '%s\n' "$FILE" > "$tmp/scope-has.txt"
decide "the failing file is one of ours: red" "$real" "keep-red: $FILE is in the scope" "$tmp/scope-has.txt"
decide "listed only in the second scope file: red" "$real" "keep-red: $FILE is in the scope" "$tmp/scope-ours.txt" "$tmp/scope-has.txt"

sed -E 's/^ FAIL   node-shared  / FAIL  /' "$real" > "$tmp/no-project.txt"
decide "a FAIL line without a project name is read too" "$tmp/no-project.txt" check

sed -E 's/^( +Tests +)1 failed/\12 failed/' "$real" > "$tmp/count-summary.txt"
decide "the summary says 2 failed tests, the section 1: red" "$tmp/count-summary.txt" "keep-red: the Failed Tests section says 1 but the summary says 2"
sed -E 's/^( Test Files +)1 failed/\13 failed/' "$real" > "$tmp/count-files.txt"
decide "the summary says 3 failed files, one was read: red" "$tmp/count-files.txt" "keep-red: 1 failing file(s) read, the summary says 3"
grep -v -E '^ +Tests +' "$real" > "$tmp/no-tests-line.txt"
decide "no Tests line: red" "$tmp/no-tests-line.txt" "keep-red: the log has no Test Files / Tests summary"
grep -v -E 'Failed Tests' "$real" > "$tmp/no-section.txt"
decide "no Failed Tests section: red" "$tmp/no-section.txt" "keep-red: the log has no Failed Tests section"
{ cat "$real"; printf ' Unhandled Errors \n Vitest caught 1 unhandled error during the test run.\n'; } > "$tmp/unhandled.txt"
decide "an unhandled error next to the failure is not judged here (the flake re-run does that): check" "$tmp/unhandled.txt" check
{ cat "$real"; printf ' Failed Suites 1\n'; } > "$tmp/suites.txt"
decide "a failed suite: red" "$tmp/suites.txt" "keep-red: the log has failed suites or type errors"
sed -E 's#src/shared/bots/bot-mcp-apps.test.ts > .*#src/shared/bots/bot-mcp-apps.test.ts [ src/shared/bots/bot-mcp-apps.test.ts ]#' "$real" > "$tmp/suite-shape.txt"
decide "a FAIL line of another shape (a suite that did not load): red" "$tmp/suite-shape.txt" "keep-red: a FAIL line has a shape this check does not read"
sed -E 's#src/shared/bots/bot-mcp-apps.test.ts#tests/e2e/some.test.ts#' "$real" > "$tmp/e2e.txt"
decide "an e2e path is never checked this way: red" "$tmp/e2e.txt" "keep-red: tests/e2e/some.test.ts is an e2e spec"
sed -E 's#src/shared/bots/bot-mcp-apps.test.ts#src/shared/../../etc/x.test.ts#' "$real" > "$tmp/dotdot.txt"
decide "a path with .. is refused: red" "$tmp/dotdot.txt" "keep-red: a failing path is not a plain repo path"
sed -E 's#refuses userinfo,#refuses\tuserinfo,#' "$real" > "$tmp/tab.txt"
decide "a test name with a tab is refused: red" "$tmp/tab.txt" "keep-red: a test name holds a tab or control character"
: > "$tmp/empty.txt"
decide "an empty log: red" "$tmp/empty.txt" "keep-red: the log has no Test Files / Tests summary"

# two failed tests in two files (one in a describe chain, one at top level)
perl -0pe 's/ Test Files  1 failed/ Test Files  2 failed/; s/ Tests  1 failed/ Tests  2 failed/; s/Failed Tests 1/Failed Tests 2/; s/(\n FAIL   node-shared  src\/shared\/bots\/bot-mcp-apps.test.ts > [^\n]*\n)/$1AssertionError: x\n\n FAIL   node-shared  src\/shared\/other\/thing.test.ts > top level test\n/' "$real" > "$tmp/two.txt"
decide "the real log with a failed test AND an EPIPE unhandled error (run 45004282909): check the failed test" "$combined" check
decide "two failed tests in two files are both listed" "$tmp/two.txt" "check $(printf '%s\t%s\n%s\t%s' "$FILE" "$NAME" 'src/shared/other/thing.test.ts' 'top level test')"

# ---- part 1b: failed suites (test files that did not load) -----------------------------------------------------------------
S1='src/renderer/src/components/bots/bot-connector-entries.test.ts'
S2='src/renderer/src/components/editor/markdown/render-mode/markdown-rich-mode.test.ts'
S3='src/renderer/src/components/editor/rich-markdown/schema/rich-markdown-prose-entities.test.ts'
EV='src/main/ipc/ephemeral-vm/ephemeral-vm.test.ts'
EVNAME='registerEphemeralVmHandlers uses an immutable plugin recipe snapshot after the plugin is removed'
suite() { # NAME LOG WANT [SCOPE_FILE...]: WANT is "none", "rerun <files joined by space>" or "keep-red: <substring>"
  local name="$1" log="$2" want="$3" out; shift 3
  out="$(unit_suite_decide "$log" "$@")"
  case "$want" in
    none) if [ "$out" = none ]; then ok "$name"; else bad "$name: got [$out]"; fi ;;
    rerun\ *) if [ "$out" = "$(printf 'rerun\n%s' "$(tr ' ' '\n' <<<"${want#rerun }")")" ]; then ok "$name"; else bad "$name: got [$out]"; fi ;;
    *) if [[ "$out" == "keep-red: "*"${want#keep-red: }"* ]]; then ok "$name"; else bad "$name: got [$out], want [$want]"; fi ;;
  esac
}
suite "no failed suite in the log: nothing to re-run" "$real" none
suite "the real log: the three files that did not load are re-run" "$suitesreal" "rerun $S1 $S2 $S3" "$tmp/scope-empty.txt" "$tmp/scope-ours.txt"
printf '%s\n' "$S2" > "$tmp/scope-suite.txt"
suite "one of them is in our scope: red" "$suitesreal" "keep-red: $S2 is in the scope" "$tmp/scope-suite.txt"
sed -E 's/Failed Suites 3/Failed Suites 2/' "$suitesreal" > "$tmp/suites-count.txt"
suite "the header says 2, three FAIL lines: red" "$tmp/suites-count.txt" "keep-red: 3 FAIL line(s) read, the header says 2"
sed -E "s# \[ $S1 \]##" "$suitesreal" > "$tmp/suites-shape.txt"
suite "a FAIL line without the [ file ] suffix is not a suite that did not load: red" "$tmp/suites-shape.txt" "keep-red: a FAIL line of the Failed Suites section has a shape"
sed -E "s#$S3#tests/e2e/some.test.ts#g" "$suitesreal" > "$tmp/suites-e2e.txt"
suite "an e2e spec is never re-run this way: red" "$tmp/suites-e2e.txt" "keep-red: tests/e2e/some.test.ts is an e2e spec"
sed -E "s#$S3#src/x/../../etc/x.test.ts#g" "$suitesreal" > "$tmp/suites-dotdot.txt"
suite "a path with .. is refused: red" "$tmp/suites-dotdot.txt" "keep-red: a failed suite's path is not a plain repo path"
sed -E 's/^( Test Files +)4 failed/\12 failed/' "$suitesreal" > "$tmp/suites-fewer.txt"
suite "the summary counts fewer failed files than suites: red" "$tmp/suites-fewer.txt" "keep-red: the summary counts 2 failed file(s), fewer than the 3 failed suite(s)"
{ cat "$suitesreal"; printf '    Type Errors  1 error\n'; } > "$tmp/suites-types.txt"
suite "type errors in the log: red" "$tmp/suites-types.txt" "keep-red: the log reports type errors"
grep -v -E '^ +Tests +|^ Test Files' "$suitesreal" > "$tmp/suites-nosummary.txt"
suite "no summary: red" "$tmp/suites-nosummary.txt" "keep-red: the log has no Test Files summary"

# The baseline reads a log with covered suites: without UNIT_SUITES_COVERED the failed suites keep it red; with the number of suites that were
# re-run it judges the one failed test, and a wrong number is caught by the file count.
out="$(unit_baseline_decide "$suitesreal")"
if [[ "$out" == "keep-red: the log has failed suites or type errors" ]]; then ok "baseline: failed suites that nobody re-ran keep the log red"; else bad "baseline without covered suites: [$out]"; fi
out="$(UNIT_SUITES_COVERED=3 unit_baseline_decide "$suitesreal")"
if [ "$out" = "$(printf 'check\n%s\t%s' "$EV" "$EVNAME")" ]; then ok "baseline: with the 3 suites re-run, the one failed test is what is left to check"; else bad "baseline with 3 covered: [$out]"; fi
out="$(UNIT_SUITES_COVERED=2 unit_baseline_decide "$suitesreal")"
if [[ "$out" == "keep-red: 1 failing file(s) read, the summary says 2" ]]; then ok "baseline: a wrong count of re-run suites is caught by the file count"; else bad "baseline with 2 covered: [$out]"; fi

# ---- part 2: the gate itself, with a stub pnpm --------------------------------------------------------------------
repo="$tmp/repo"
mkdir -p "$repo/src/mine" "$repo/src/shared/git/branches" "$repo/bin" "$repo/custom"
git -C "$repo" init -q
printf 'v1.0.0\n' > "$repo/custom/BASE"
: > "$repo/src/upstream-only.txt"
: > "$repo/$ORIGIN"
mkdir -p "$repo/.github/workflows"; : > "$repo/.github/workflows/release-cut.yml"; : > "$repo/.github/workflows/custom-keep.yml"; : > "$repo/.github/dependabot.yml"
git -C "$repo" add -A && git -C "$repo" commit -q -m "upstream release"
git -C "$repo" tag v1.0.0
: > "$repo/src/mine/mine.test.ts"
: > "$repo/src/mine/mine.ts" # a changed source file: the `unit-related` gate runs only when one exists
git -C "$repo" add -A && git -C "$repo" commit -q -m "our customization"
printf 'src/mine/mine.test.ts\n' > "$tmp/our-files.txt"

cat > "$repo/bin/pnpm" <<'STUB'
#!/usr/bin/env bash
# Stub. `install` is logged with its directory. A vitest call with --reporter=json is the run on the pristine release: it writes a json
# report whose failed tests come from $UP_FAILED (lines "<file><TAB><name>"). A vitest call that names a test file is a re-run: inside the
# worktree of the release (the unhandled-error baseline) it replays $UP_RUN_LOG from its $UP_RUN_FROM-th call on (counted in $STUB_UPCOUNT)
# and exits $UP_RUN_RC, anywhere else (the flake re-run) it replays $RERUN_LOG and exits $RERUN_RC. Any other vitest call is the first run:
# it replays $FIRST_LOG.
echo "$* [in $PWD]" >> "$STUB_CALLS"
[ "$1" != install ] || exit "${INSTALL_RC:-0}"
if [[ " $* " == *" --reporter=json "* ]]; then
  find .github -type f | LC_ALL=C sort | tr '\n' ' ' > "$STUB_CALLS.gh"
  out=""
  for a in "$@"; do case "$a" in --outputFile=*) out="${a#--outputFile=}" ;; esac; done
  [ "${UP_NO_JSON:-}" != 1 ] || exit 2
  jq -n --arg root "$PWD" --arg spec "${UP_FAILED:-}" \
    '{numTotalTests: 5, testResults: [($spec | split("\n") | map(select(length > 0) | split("\t")) | group_by(.[0])[] | {name: ($root + "/" + .[0][0]), assertionResults: map({fullName: .[1], status: "failed"})})]}' > "$out"
  [ -z "${UP_FAILED:-}" ] || exit 1
  exit 0
fi
for a in "$@"; do
  case "$a" in *.test.ts)
    if [[ "$PWD" == */tree ]]; then
      n=$(( $(cat "$STUB_UPCOUNT" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$STUB_UPCOUNT"
      if [ -n "${UP_RUN_LOG:-}" ] && [ "$n" -ge "${UP_RUN_FROM:-1}" ]; then cat "$UP_RUN_LOG"; exit "${UP_RUN_RC:-1}"; fi
      printf ' Test Files  1 passed (1)\n      Tests  2 passed (2)\n'; exit 0
    fi
    echo "[stub] re-run of $a"; [ -z "${RERUN_LOG:-}" ] || cat "$RERUN_LOG"
    # RERUN_RCS="0,1": the 1st re-run exits 0, the 2nd (and later ones) exit 1. RERUN_RC applies to every re-run.
    if [ -n "${RERUN_RCS:-}" ]; then
      n=$(( $(cat "$STUB_CALLS.rerun" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$STUB_CALLS.rerun"
      IFS=, read -r -a rcs <<<"$RERUN_RCS"; idx=$((n - 1)); [ "$idx" -lt "${#rcs[@]}" ] || idx=$((${#rcs[@]} - 1))
      exit "${rcs[$idx]}"
    fi
    exit "${RERUN_RC:-0}" ;;
  esac
done
cat "$FIRST_LOG"
exit "${FIRST_RC:-1}"
STUB
chmod +x "$repo/bin/pnpm"

UP_SAME="$(printf '%s\t%s' "$FILE" "$NAME")"
run_gate() { # NAME FIRST_LOG [MODE] [OUR_FILES] [CHANGED_BASE] -> g_status g_calls g_note g_warn g_log (env GATE, UP_FAILED, UP_NO_JSON, INSTALL_RC pass through)
  local name="$1" out="$tmp/out-$1" mode="${3:-sync}" ours="${4:-$tmp/our-files.txt}" cbase="${5:-v1.0.0}" gate="${GATE:-unit}"
  rm -rf "$out" "$tmp/upcount.txt"; : > "$tmp/calls.txt"; rm -f "$tmp/calls.txt.rerun"
  ( cd "$repo" && env PATH="$repo/bin:$PATH" STUB_CALLS="$tmp/calls.txt" FIRST_LOG="$2" FIRST_RC=1 SYNC_PR="${SYNC_PR:-}" \
      UP_FAILED="${UP_FAILED:-}" UP_NO_JSON="${UP_NO_JSON:-}" INSTALL_RC="${INSTALL_RC:-0}" RERUN_RC="${RERUN_RC:-0}" RERUN_RCS="${RERUN_RCS:-}" \
      RERUN_LOG="${RERUN_LOG:-}" UP_RUN_LOG="${UP_RUN_LOG:-}" UP_RUN_RC="${UP_RUN_RC:-1}" UP_RUN_FROM="${UP_RUN_FROM:-1}" STUB_UPCOUNT="$tmp/upcount.txt" \
      bash "$scripts/run-gates.sh" --out "$out" --mode "$mode" --changed-base "$cbase" --our-files "$ours" --only "$gate" ) > "$tmp/gate-$name.out" 2>&1 || true
  g_status="$(jq -r '.gates[] | select(.id == "'"$gate"'") | .status' "$out/gates.json")"
  g_calls="$(wc -l < "$tmp/calls.txt" | tr -d ' ')"
  g_note="$(jq -r '.gates[] | select(.id == "'"$gate"'") | .note' "$out/gates.json")"
  g_warn="$(jq -r '.gates[] | select(.id == "'"$gate"'") | .warnings | join(" / ")' "$out/gates.json")"
  g_log="$out/logs/$gate.log"
}
worktrees() { git -C "$repo" worktree list | wc -l | tr -d ' '; }
rerunreal="$here/fixtures/gate-logs/vitest-unhandled-epipe-rerun.txt"
up_runs() { grep -c -E "^exec vitest run --config config/vitest.config.ts $ORIGIN \[in .*/tree\]$" "$tmp/calls.txt" || true; }
installs() { grep -c -E '^install --frozen-lockfile \[in .*/tree\]$' "$tmp/calls.txt" || true; }

UP_FAILED="$UP_SAME" run_gate same "$real"
if [ "$g_status" = pass ] && grep -q "also fail on pristine upstream v1.0.0" <<<"$g_note" && grep -q "$FILE" <<<"$g_warn" && grep -q 'not counted\|Not counted' <<<"$g_warn"; then
  ok "gate: the same test fails on the pristine release = pass, with the test named in the note and the warning"
else bad "gate same: status=$g_status note=[$g_note] warn=[$g_warn]"; fi
if [ "$(cat "$tmp/calls.txt.gh")" = ".github/workflows/custom-keep.yml " ]; then ok "gate: the release's worktree has no upstream workflow or dependabot file, as after a sync"
else bad "gate foreign-ci: the worktree held [$(cat "$tmp/calls.txt.gh")]"; fi
if grep -q -E '^install --frozen-lockfile \[in .*/tree\]$' "$tmp/calls.txt" && grep -q -- "--reporter=json" "$tmp/calls.txt" && grep -q -- "$FILE" <<<"$(grep -- '--reporter=json' "$tmp/calls.txt")"; then
  ok "gate: dependencies are installed in the worktree of the release, and only the failed test file is run there"
else bad "gate calls: $(cat "$tmp/calls.txt")"; fi
if [ "$(worktrees)" = 1 ]; then ok "gate: the worktree of the release is gone afterwards"; else bad "worktrees left: $(git -C "$repo" worktree list)"; fi
if grep -q 'unit baseline: every one of them fails on upstream v1.0.0 as well' "$g_log"; then ok "gate: the decision is printed in the gate log"; else bad "gate log: $(grep 'unit baseline' "$g_log" || echo none)"; fi

UP_FAILED="" run_gate passes-upstream "$real"
if [ "$g_status" = fail ] && grep -q 'pass on upstream v1.0.0, so this change broke them' "$g_log"; then ok "gate: the test passes on the pristine release = this change broke it = red"; else bad "gate passes-upstream: status=$g_status"; fi
if grep -q "unit rerun alone: $FILE does not exist in this checkout" "$g_log"; then ok "gate: a failed file that is missing from the checkout is never judged by a run alone = red"; else bad "gate passes-upstream: no missing-file line in the log"; fi

UP_FAILED="$(printf '%s\t%s' "$FILE" 'another test name')" run_gate other-name "$real"
if [ "$g_status" = fail ]; then ok "gate: upstream fails a different test of that file = red"; else bad "gate other-name: status=$g_status"; fi

UP_NO_JSON=1 UP_FAILED="$UP_SAME" run_gate no-json "$real"
if [ "$g_status" = fail ] && grep -q 'produced no usable result' "$g_log"; then ok "gate: the run on the release left no report = red"; else bad "gate no-json: status=$g_status"; fi
if [ "$(worktrees)" = 1 ]; then ok "gate: and the worktree is still removed"; else bad "worktrees left after a failed run"; fi

INSTALL_RC=1 UP_FAILED="$UP_SAME" run_gate install-fails "$real"
if [ "$g_status" = fail ]; then ok "gate: the install on the release fails = red"; else bad "gate install-fails: status=$g_status"; fi

printf 'src/mine/mine.test.ts\n%s\n' "$FILE" > "$tmp/our-files-incl.txt"
mkdir -p "$repo/$(dirname "$FILE")"; : > "$repo/$FILE" # the gate's scope holds only files that exist in the checkout
UP_FAILED="$UP_SAME" run_gate ours "$real" sync "$tmp/our-files-incl.txt"
rm -f "$repo/$FILE"
if [ "$g_status" = fail ] && [ "$g_calls" = 1 ]; then ok "gate: the failing file is one of ours = red, the release is not even run"; else bad "gate ours: status=$g_status calls=$g_calls"; fi

# An ordinary pull request is measured against its trusted BASE COMMIT (CHANGED_BASE), so pre-existing failures on the base branch
# (including fork-divergent upstream tests) are not blamed on the PR; a hand-fixed sync PR (SYNC_PR=1) still compares with custom/BASE.
UP_FAILED="$UP_SAME" run_gate pr "$real" pr
if [ "$g_status" = pass ] && grep -q "also fail on base commit v1.0.0" <<<"$g_note" && grep -q "$FILE" <<<"$g_warn" && grep -q 'the runner, not this change' <<<"$g_warn"; then
  ok "gate: an ordinary pull request whose failed test fails on the base commit too = pass, the warning names the test"
else bad "gate pr: status=$g_status note=[$g_note] warn=[$g_warn]"; fi
if grep -q -E '^install --frozen-lockfile \[in .*/tree\]$' "$tmp/calls.txt" && [ "$(worktrees)" = 1 ]; then ok "gate: pull request: the base commit is installed in a worktree that is removed afterwards"; else bad "gate pr calls: $(cat "$tmp/calls.txt")"; fi

UP_FAILED="" run_gate pr-passes-upstream "$real" pr
if [ "$g_status" = fail ] && grep -q 'pass on base commit v1.0.0, so this change broke them' "$g_log"; then ok "gate: pull request: the test passes on the base commit = this change broke it = red"; else bad "gate pr-passes-upstream: status=$g_status"; fi

printf 'v0.0.1\n' > "$repo/custom/BASE"
UP_FAILED="$UP_SAME" run_gate pr-tree-base "$real" pr
if [ "$g_status" = pass ] && grep -q "base commit v1.0.0" <<<"$g_note"; then ok "gate: pull request: the baseline comes from CHANGED_BASE, a changed custom/BASE in the checkout is ignored"; else bad "gate pr-tree-base: status=$g_status note=[$g_note]"; fi
printf 'v1.0.0\n' > "$repo/custom/BASE"

SYNC_PR=1 UP_FAILED="$UP_SAME" run_gate sync-pr "$real" pr
if [ "$g_status" = pass ] && grep -q "also fail on pristine upstream v1.0.0" <<<"$g_note"; then ok "gate: a hand-fixed sync PR (SYNC_PR=1) still compares with pristine upstream custom/BASE"; else bad "gate sync-pr: status=$g_status note=[$g_note]"; fi

if out="$(cd "$repo" && MODE=pr SYNC_PR="" CHANGED_BASE=nonexistent-sha unit_baseline_open 2>&1)"; then bad "pr-bad-base should fail"; elif grep -q 'base commit nonexistent-sha is not available' <<<"$out"; then ok "gate: pull request: an unresolvable CHANGED_BASE = red"; else bad "gate pr-bad-base: [$out]"; fi

empty_tree="$(git -C "$repo" hash-object -t tree /dev/null)"
git -C "$repo" tag nobase "$(git -C "$repo" commit-tree -m 'base without custom/BASE' "$empty_tree")"
SYNC_PR=1 UP_FAILED="$UP_SAME" run_gate pr-no-base "$real" pr "$tmp/our-files.txt" nobase
if [ "$g_status" = pass ] && grep -q "pristine upstream v1.0.0" <<<"$g_note"; then ok "gate: sync PR reads custom/BASE from the merge tree"; else bad "gate pr-no-base: status=$g_status"; fi

printf 'not-a-tag\n' > "$repo/custom/BASE"
UP_FAILED="$UP_SAME" run_gate bad-base "$real"
if [ "$g_status" = fail ] && grep -q 'custom/BASE is not a release tag' "$g_log"; then ok "gate: a custom/BASE that is no release tag = red"; else bad "gate bad-base: status=$g_status"; fi
printf 'v1.0.0\n' > "$repo/custom/BASE"

# A failed upstream test AND an unhandled error of an unrelated flaky file in the same run (run 45004282909): each part is checked on its own.
UP_FAILED="$UP_SAME" RERUN_RC=0 run_gate combo "$combined"
if [ "$g_status" = pass ] && [ "$g_calls" = 4 ] && grep -q "also fail on pristine upstream v1.0.0" <<<"$g_note" && grep -q 'did not reproduce' <<<"$g_note"; then
  ok "gate: failed upstream test + unhandled error: both covered (baseline, then one re-run of the flaky file) = pass"
else bad "gate combo: status=$g_status calls=$g_calls note=[$g_note]"; fi
if grep -q -- "$ORIGIN" <<<"$(sed -n '4p' "$tmp/calls.txt")" && ! grep -q -- "$FILE" <<<"$(sed -n '4p' "$tmp/calls.txt")"; then ok "gate: the re-run names only the flaky file, not the failed upstream test"; else bad "combo re-run call: $(sed -n '4p' "$tmp/calls.txt")"; fi

UP_FAILED="$UP_SAME" RERUN_RC=1 run_gate combo-rerun-fails "$combined"
if [ "$g_status" = fail ] && [ "$g_calls" = 4 ]; then ok "gate: the flaky file fails again on its re-run = red"; else bad "gate combo-rerun-fails: status=$g_status calls=$g_calls"; fi

UP_FAILED="" RERUN_RC=0 run_gate combo-passes-upstream "$combined"
if [ "$g_status" = fail ] && [ "$g_calls" = 3 ]; then ok "gate: the failed test passes on upstream = red, and the flaky file is not re-run"; else bad "gate combo-passes-upstream: status=$g_status calls=$g_calls"; fi

printf 'src/mine/mine.test.ts\n%s\n' "$ORIGIN" > "$tmp/our-files-origin.txt"
UP_FAILED="$UP_SAME" RERUN_RC=0 run_gate combo-origin-ours "$combined" sync "$tmp/our-files-origin.txt"
if [ "$g_status" = fail ] && [ "$g_calls" = 3 ]; then ok "gate: the unhandled error comes from a file of ours = red even when the failed test is covered"; else bad "gate combo-origin-ours: status=$g_status calls=$g_calls"; fi

printf '%s\n' ' Test Files  1 passed (1)' '      Tests  3 passed (3)' > "$tmp/green.txt"
run_gate green "$tmp/green.txt"
if [ "$g_status" = fail ]; then ok "gate: a first run that exits red with a green log never passes by the baseline"; else bad "gate green log: status=$g_status"; fi

# `unit-related` (a pull request's tests that import the changed sources) gets the same verdict: a test of upstream's that fails on the
# runner and on the pristine release is not counted (v1.4.271 sync merged into #45: BotWebhooksCard, ephemeral-vm and two more failed there).
GATE=unit-related UP_FAILED="$UP_SAME" run_gate related-same "$real" pr
if [ "$g_status" = pass ] && grep -q "also fail on base commit v1.0.0" <<<"$g_note" && grep -q "$FILE" <<<"$g_warn"; then
  ok "gate unit-related: a failed test that fails on the base commit too = pass, named in the warning"
else bad "gate related-same: status=$g_status note=[$g_note] warn=[$g_warn]"; fi
if grep -q -- "vitest related" "$tmp/calls.txt" && grep -q -E '^install --frozen-lockfile \[in .*/tree\]$' "$tmp/calls.txt" && [ "$(worktrees)" = 1 ]; then ok "gate unit-related: the related run, then the base commit installed in a worktree that is removed"; else bad "gate related calls: $(cat "$tmp/calls.txt")"; fi

GATE=unit-related UP_FAILED="" run_gate related-passes-upstream "$real" pr
if [ "$g_status" = fail ] && grep -q 'pass on base commit v1.0.0, so this change broke them' "$g_log"; then ok "gate unit-related: the test passes on the base commit = this change broke it = red"; else bad "gate related-passes-upstream: status=$g_status"; fi

mkdir -p "$repo/$(dirname "$FILE")"; : > "$repo/$FILE"
GATE=unit-related UP_FAILED="$UP_SAME" run_gate related-ours "$real" pr "$tmp/our-files-incl.txt"
rm -f "$repo/$FILE"
if [ "$g_status" = fail ] && [ "$g_calls" = 1 ]; then ok "gate unit-related: the failing file is one of ours = red, the release is not even run"; else bad "gate related-ours: status=$g_status calls=$g_calls"; fi

GATE=unit-related run_gate related-green "$tmp/green.txt" pr
if [ "$g_status" = fail ]; then ok "gate unit-related: a red exit with a green log never passes by the baseline"; else bad "gate related-green: status=$g_status"; fi

# Test files that failed to LOAD in the shared run (pull request 45: three of them in one run, one in the re-run of the same commit): each is
# re-run alone once, and the gate passes only when they pass alone AND the rest of the red is covered as before.
for f in "$S1" "$S2" "$S3"; do mkdir -p "$repo/$(dirname "$f")"; : > "$repo/$f"; done
EVUP="$(printf '%s\t%s' "$EV" "$EVNAME")"
UP_FAILED="$EVUP" RERUN_RC=0 run_gate suites "$suitesreal"
if [ "$g_status" = pass ] && [ "$g_calls" = 4 ] && grep -q 'failed to load in the shared run and passed alone' <<<"$g_note" && grep -q "also fail on pristine upstream v1.0.0" <<<"$g_note" && grep -q "$S2" <<<"$g_warn"; then
  ok "gate: three files that did not load pass alone, the failed test fails on the pristine release too = pass, all of it in the note and the warning"
else bad "gate suites: status=$g_status calls=$g_calls note=[$g_note] warn=[$g_warn]"; fi
if grep -q -- "$S1" <<<"$(sed -n '2p' "$tmp/calls.txt")" && grep -q -- "$S3" <<<"$(sed -n '2p' "$tmp/calls.txt")" && ! grep -q -- "$EV" <<<"$(sed -n '2p' "$tmp/calls.txt")"; then
  ok "gate: the re-run names exactly the files that did not load"
else bad "gate suites re-run call: $(sed -n '2p' "$tmp/calls.txt")"; fi
if [ "$(worktrees)" = 1 ]; then ok "gate: no worktree is left behind"; else bad "worktrees left: $(git -C "$repo" worktree list)"; fi

UP_FAILED="$EVUP" RERUN_RC=1 run_gate suites-fail-alone "$suitesreal"
if [ "$g_status" = fail ] && [ "$g_calls" = 2 ] && grep -q 'the re-run exited with code 1, so the gate stays red' "$g_log"; then ok "gate: a file that also fails alone is broken for real = red, the release is not even run"; else bad "gate suites-fail-alone: status=$g_status calls=$g_calls"; fi

mkdir -p "$repo/$(dirname "$EV")"; : > "$repo/$EV"
UP_FAILED="" RERUN_RCS="0,1" run_gate suites-test-fails-alone "$suitesreal"
if [ "$g_status" = fail ] && [ "$g_calls" = 5 ] && grep -q 'pass on upstream v1.0.0, so this change broke them' "$g_log"; then ok "gate: the suites pass alone, the failed test passes on the pristine release and fails alone too = this change broke it = red"; else bad "gate suites-test-fails-alone: status=$g_status calls=$g_calls"; fi
UP_FAILED="" RERUN_RCS="0,0" run_gate suites-test-passes-alone "$suitesreal"
if [ "$g_status" = pass ] && [ "$g_calls" = 5 ] && grep -q 'passed when their file ran alone' <<<"$g_note" && grep -q 'failed to load in the shared run and passed alone' <<<"$g_note"; then ok "gate: the suites and the failed test all pass alone = shared-run pollution only = pass"; else bad "gate suites-test-passes-alone: status=$g_status calls=$g_calls note=[$g_note]"; fi
rm -f "$repo/$EV"

printf 'src/mine/mine.test.ts\n%s\n' "$S2" > "$tmp/our-files-suite.txt"
UP_FAILED="$EVUP" RERUN_RC=0 run_gate suites-ours "$suitesreal" sync "$tmp/our-files-suite.txt"
if [ "$g_status" = fail ] && [ "$g_calls" = 1 ]; then ok "gate: a file that did not load is one of ours = red, nothing is re-run"; else bad "gate suites-ours: status=$g_status calls=$g_calls"; fi

# Only suites failed (no failed test, no unhandled error): a summary of three failed test files and no failed test.
sed -n '1,20p' "$suitesreal" | grep -v -E '^ *$|^⎯{4,}.*Failed Tests' | sed -e '/Failed Tests/,$d' > "$tmp/suites-only.txt"
printf '\n Test Files  3 failed | 1230 passed | 9 skipped (1242)\n      Tests  5479 passed | 21 skipped (5500)\n' >> "$tmp/suites-only.txt"
UP_FAILED="" RERUN_RC=0 run_gate suites-only "$tmp/suites-only.txt"
if [ "$g_status" = pass ] && [ "$g_calls" = 2 ] && grep -q 'failed to load in the shared run and passed alone' <<<"$g_note"; then ok "gate: only files that did not load, and they pass alone = pass, with no run on the pristine release"; else bad "gate suites-only: status=$g_status calls=$g_calls note=[$g_note]"; fi
UP_FAILED="" RERUN_RC=1 run_gate suites-only-fail "$tmp/suites-only.txt"
if [ "$g_status" = fail ] && [ "$g_calls" = 2 ]; then ok "gate: only files that did not load, and one fails alone = red"; else bad "gate suites-only-fail: status=$g_status calls=$g_calls"; fi

# A failed test that passes on the pristine release is this change's doing only when its file fails alone too (pull request 70: a store
# test read window.api after an earlier file of the same worker had removed it; it passes alone).
mkdir -p "$repo/$(dirname "$FILE")"; : > "$repo/$FILE"
UP_FAILED="" RERUN_RC=0 run_gate alone-pass "$real"
if [ "$g_status" = pass ] && [ "$g_calls" = 4 ] && grep -q 'passed when their file ran alone' <<<"$g_note" && grep -q "$FILE" <<<"$g_warn" && grep -q 'passed when their file ran alone' <<<"$g_warn"; then
  ok "gate: the failed test passes on the pristine release but its file passes alone = shared-run pollution = pass, named in the note and the warning"
else bad "gate alone-pass: status=$g_status calls=$g_calls note=[$g_note] warn=[$g_warn]"; fi
if grep -q -- "$FILE" <<<"$(sed -n '4p' "$tmp/calls.txt")" && ! grep -q -- '--reporter=json' <<<"$(sed -n '4p' "$tmp/calls.txt")"; then ok "gate: the file is run alone in this checkout, after the run on the pristine release"; else bad "gate alone call: $(sed -n '4p' "$tmp/calls.txt")"; fi
if [ "$(worktrees)" = 1 ]; then ok "gate: no worktree is left behind"; else bad "worktrees left: $(git -C "$repo" worktree list)"; fi
UP_FAILED="" RERUN_RC=1 run_gate alone-fail "$real"
if [ "$g_status" = fail ] && [ "$g_calls" = 4 ] && grep -q 'pass on upstream v1.0.0, so this change broke them' "$g_log"; then ok "gate: the file fails alone too = this change broke it = red"; else bad "gate alone-fail: status=$g_status calls=$g_calls"; fi
UP_FAILED="" RERUN_RC=124 run_gate alone-timeout "$real"
if [ "$g_status" = fail ] && [ "$g_calls" = 4 ] && grep -q 'pass on upstream v1.0.0, so this change broke them' "$g_log"; then ok "gate: the run alone times out (exit 124) = no evidence it passes = red"; else bad "gate alone-timeout: status=$g_status calls=$g_calls"; fi
GATE=unit-related UP_FAILED="" RERUN_RC=0 run_gate related-alone-pass "$real" pr
if [ "$g_status" = pass ] && [ "$g_calls" = 4 ] && grep -q 'passed when their file ran alone' <<<"$g_note" && grep -q "$FILE" <<<"$g_warn"; then ok "gate unit-related: the same verdict, a test that passes on the release and alone is not counted"; else bad "gate related-alone-pass: status=$g_status calls=$g_calls note=[$g_note] warn=[$g_warn]"; fi
# The rehearsal's shape (a failed test and an EPIPE that comes back), with a test that passes on the release: it passes alone, and the ONE
# installed release then serves the unhandled-error check too (no second worktree, no second install).
UP_FAILED="" RERUN_RCS="0,1" RERUN_LOG="$rerunreal" UP_RUN_LOG="$rerunreal" run_gate alone-then-epipe "$combined"
if [ "$g_status" = pass ] && [ "$(installs)" = 1 ] && [ "$(up_runs)" = 1 ] && [ "$(worktrees)" = 1 ] && grep -q 'passed when their file ran alone' <<<"$g_warn" && grep -q 'Not counted: unhandled error(s) Error: write EPIPE' <<<"$g_warn"; then
  ok "gate: passes alone, then the EPIPE that comes back is raised by the release too = pass, two warnings, ONE installed release"
else bad "gate alone-then-epipe: status=$g_status installs=$(installs) runs=$(up_runs) worktrees=$(worktrees) warn=[$g_warn]"; fi
if grep -q -- "$FILE" <<<"$(sed -n '4p' "$tmp/calls.txt")" && grep -q -- "$ORIGIN" <<<"$(sed -n '5p' "$tmp/calls.txt")"; then ok "gate: the alone run comes before the re-run of the flaky file"; else bad "gate alone-then-epipe calls: $(cat "$tmp/calls.txt")"; fi
rm -f "$repo/$FILE"

# One failed test fails on the pristine release too, the other passes there and passes alone: both are covered, each by its own evidence.
mkdir -p "$repo/src/shared/other"; : > "$repo/src/shared/other/thing.test.ts"
UP_FAILED="$UP_SAME" RERUN_RC=0 run_gate alone-mixed "$tmp/two.txt"
if [ "$g_status" = pass ] && grep -q 'passed when their file ran alone' <<<"$g_note" && grep -q "also fail on pristine upstream v1.0.0" <<<"$g_note" && grep -q 'every other failed test fails on upstream v1.0.0 as well' "$g_log"; then
  ok "gate: one test covered by the pristine release and one by passing alone = pass, both named"
else bad "gate alone-mixed: status=$g_status note=[$g_note]"; fi
if grep -q 'src/shared/other/thing.test.ts' <<<"$(sed -n '4p' "$tmp/calls.txt")" && ! grep -q -- "$FILE" <<<"$(sed -n '4p' "$tmp/calls.txt")"; then ok "gate: only the file that passes on the pristine release is run alone"; else bad "gate alone-mixed call: $(sed -n '4p' "$tmp/calls.txt")"; fi
rm -f "$repo/src/shared/other/thing.test.ts"

GATE=unit-related UP_FAILED="$EVUP" RERUN_RC=0 run_gate related-suites "$suitesreal" pr
if [ "$g_status" = pass ] && grep -q 'failed to load in the shared run and passed alone' <<<"$g_note"; then ok "gate unit-related: the same verdict for a pull request's related tests"; else bad "gate related-suites: status=$g_status note=[$g_note]"; fi
for f in "$S1" "$S2" "$S3"; do rm -f "$repo/$f"; done

# ---- part 3: an unhandled error that comes back on its re-run ----------------------------------------------------------------
# Rehearsal 45773947221 (ubuntu-26.04, Node 24.22.3): the upstream test file threw `write EPIPE` in the shared run AND on its one re-run
# alone (fixtures/gate-logs/vitest-unhandled-epipe-rerun.txt, the real re-run output: 2 tests passed, 1 error, exit 1), so the gate stayed red
# although nothing of ours was involved. It is not counted only when the pristine release raises the same error too.
flakereal="$here/fixtures/unit-flake-real.txt"

sig="$(unit_unhandled_signatures "$rerunreal")"
if [ "$sig" = "$(printf '%s\t%s' "$ORIGIN" 'Error: write EPIPE')" ]; then ok "signatures: the real re-run log gives one error, its file and its first line"; else bad "signatures of the real re-run: [$sig]"; fi
sig="$(unit_unhandled_signatures "$flakereal")"
if [ "$sig" = "$(printf '%s\t%s' "$ORIGIN" 'Error: write EPIPE')" ]; then ok "signatures: two identical errors of the real first run are one signature"; else bad "signatures of the real first run: [$sig]"; fi
if [ -z "$(unit_unhandled_signatures "$real")" ]; then ok "signatures: a log without an Unhandled Errors section gives none"; else bad "signatures of a log without unhandled errors"; fi

busy_loops() { { pgrep -x yes || true; } | wc -l | tr -d ' '; }
loops_before="$(busy_loops)"
RERUN_RC=1 RERUN_LOG="$rerunreal" UP_RUN_LOG="$rerunreal" run_gate unh-up-same "$flakereal"
if [ "$g_status" = pass ] && grep -q 'Not counted: unhandled error(s) Error: write EPIPE' <<<"$g_warn" && grep -q "$ORIGIN" <<<"$g_warn" && grep -q 'pristine upstream v1.0.0' <<<"$g_warn" && grep -q 'not counted' <<<"$g_note"; then
  ok "gate: the error comes back on the re-run and the pristine release raises it too = pass, Not counted, file and error named"
else bad "gate unh-up-same: status=$g_status note=[$g_note] warn=[$g_warn]"; fi
if [ "$(up_runs)" = 1 ] && [ "$(installs)" = 1 ] && [ "$(worktrees)" = 1 ]; then ok "gate: one run of that file on the installed release, and the worktree is gone afterwards"; else bad "gate unh-up-same calls: $(cat "$tmp/calls.txt") worktrees=$(worktrees)"; fi
if grep -q 'with every CPU busy' "$g_log" && [ "$(busy_loops)" = "$loops_before" ]; then ok "gate: the release runs with every CPU busy, and no busy loop is left afterwards"; else bad "gate unh-up-same: busy loops before=$loops_before after=$(busy_loops)"; fi

RERUN_RC=1 RERUN_LOG="$rerunreal" UP_RUN_LOG="$rerunreal" UP_RUN_FROM=3 run_gate unh-up-third "$flakereal"
if [ "$g_status" = pass ] && [ "$(up_runs)" = 3 ] && grep -q 'run 3 of at most 6' <<<"$g_note"; then ok "gate: a race that shows on the release only on its third run = pass after three runs"; else bad "gate unh-up-third: status=$g_status runs=$(up_runs) note=[$g_note]"; fi

RERUN_RC=1 RERUN_LOG="$rerunreal" UP_RUN_LOG="" run_gate unh-up-never "$flakereal"
if [ "$g_status" = fail ] && [ "$(up_runs)" = 6 ] && grep -q 'upstream v1.0.0 did not raise these in 6 run(s)' "$g_log" && [ "$(worktrees)" = 1 ]; then
  ok "gate: the release never raises it in 6 runs = red (it may come from this change)"
else bad "gate unh-up-never: status=$g_status runs=$(up_runs) worktrees=$(worktrees)"; fi

strip_ansi < "$rerunreal" | sed 's/Error: write EPIPE/Error: read ECONNRESET/' > "$tmp/up-other-error.txt"
RERUN_RC=1 RERUN_LOG="$rerunreal" UP_RUN_LOG="$tmp/up-other-error.txt" run_gate unh-up-other "$flakereal"
if [ "$g_status" = fail ] && [ "$(up_runs)" = 6 ] && grep -q 'did not raise these' "$g_log"; then ok "gate: the release raises a DIFFERENT error from that file = red"; else bad "gate unh-up-other: status=$g_status runs=$(up_runs)"; fi

RERUN_RC=1 RERUN_LOG="$rerunreal" UP_RUN_LOG=/dev/null UP_RUN_RC=124 run_gate unh-up-crash "$flakereal"
if [ "$g_status" = fail ] && [ "$(up_runs)" = 1 ] && grep -q 'baseline run 1 exited with code 124 without a test summary' "$g_log" && [ "$(worktrees)" = 1 ]; then
  ok "gate: the run on the release itself fails (no output, exit 124) = red after that one run, no more tries"
else bad "gate unh-up-crash: status=$g_status runs=$(up_runs) worktrees=$(worktrees)"; fi

INSTALL_RC=1 RERUN_RC=1 RERUN_LOG="$rerunreal" UP_RUN_LOG="$rerunreal" run_gate unh-install-fails "$flakereal"
if [ "$g_status" = fail ] && [ "$(up_runs)" = 0 ] && grep -q 'pnpm install failed on upstream v1.0.0' "$g_log" && [ "$(worktrees)" = 1 ]; then
  ok "gate: the release cannot be installed = red, nothing is run there, the worktree is still removed"
else bad "gate unh-install-fails: status=$g_status runs=$(up_runs) worktrees=$(worktrees)"; fi

printf 'not-a-tag\n' > "$repo/custom/BASE"
RERUN_RC=1 RERUN_LOG="$rerunreal" UP_RUN_LOG="$rerunreal" run_gate unh-bad-base "$flakereal"
printf 'v1.0.0\n' > "$repo/custom/BASE"
if [ "$g_status" = fail ] && [ "$(up_runs)" = 0 ] && grep -q 'custom/BASE is not a release tag' "$g_log"; then ok "gate: no pristine release to compare with = red"; else bad "gate unh-bad-base: status=$g_status runs=$(up_runs)"; fi

RERUN_RC=1 RERUN_LOG="$rerunreal" UP_RUN_LOG="$rerunreal" run_gate unh-ours "$flakereal" sync "$tmp/our-files-origin.txt"
if [ "$g_status" = fail ] && [ "$g_calls" = 1 ]; then ok "gate: the error comes from a file of ours = red, no re-run, nothing run on the release"; else bad "gate unh-ours: status=$g_status calls=$g_calls"; fi

strip_ansi < "$rerunreal" | sed -E 's/^( Test Files +)1 passed \(1\)/\11 failed (1)/; s/^( +Tests +)2 passed \(2\)/\11 failed | 1 passed (2)/' > "$tmp/rerun-failed-test.txt"
RERUN_RC=1 RERUN_LOG="$tmp/rerun-failed-test.txt" UP_RUN_LOG="$rerunreal" run_gate unh-rerun-fails-a-test "$flakereal"
if [ "$g_status" = fail ] && [ "$(up_runs)" = 0 ] && grep -q 'the re-run is not only unhandled errors' "$g_log"; then ok "gate: the re-run also FAILS a test = red, nothing is excused, nothing run on the release"; else bad "gate unh-rerun-fails-a-test: status=$g_status runs=$(up_runs)"; fi

RERUN_RC=124 RERUN_LOG="$rerunreal" UP_RUN_LOG="$rerunreal" run_gate unh-rerun-timeout "$flakereal"
if [ "$g_status" = fail ] && [ "$(up_runs)" = 0 ]; then ok "gate: the re-run times out (exit 124) = red"; else bad "gate unh-rerun-timeout: status=$g_status runs=$(up_runs)"; fi

# The rehearsal's own shape: a failed upstream test AND the EPIPE that comes back. Both are checked on ONE installed release.
UP_FAILED="$UP_SAME" RERUN_RC=1 RERUN_LOG="$rerunreal" UP_RUN_LOG="$rerunreal" run_gate unh-combo "$combined"
if [ "$g_status" = pass ] && [ "$(installs)" = 1 ] && [ "$(up_runs)" = 1 ] && grep -q "Not counted: 1 unit test(s)" <<<"$g_warn" && grep -q 'Not counted: unhandled error(s) Error: write EPIPE' <<<"$g_warn"; then
  ok "gate: a failed upstream test + an EPIPE that comes back, both raised by the release too = pass, two Not counted warnings, one install"
else bad "gate unh-combo: status=$g_status installs=$(installs) runs=$(up_runs) warn=[$g_warn]"; fi
if [ "$(worktrees)" = 1 ]; then ok "gate: and no worktree is left"; else bad "worktrees left after unh-combo"; fi

UP_FAILED="" RERUN_RC=1 RERUN_LOG="$rerunreal" UP_RUN_LOG="$rerunreal" run_gate unh-combo-test-ours "$combined"
if [ "$g_status" = fail ] && [ "$(up_runs)" = 0 ] && ! grep -q 'Re-running just those files' "$g_log"; then ok "gate: the failed test passes on the release (this change broke it) = red, the EPIPE is never even looked at"; else bad "gate unh-combo-test-ours: status=$g_status runs=$(up_runs)"; fi

GATE=unit-related RERUN_RC=1 RERUN_LOG="$rerunreal" UP_RUN_LOG="$rerunreal" run_gate unh-related "$flakereal" pr
if [ "$g_status" = pass ] && grep -q 'Not counted: unhandled error(s) Error: write EPIPE' <<<"$g_warn"; then ok "gate unit-related: the same verdict for a pull request's related tests"; else bad "gate unh-related: status=$g_status warn=[$g_warn]"; fi

exit "$([ "$fails" -eq 0 ] && echo 0 || echo 1)"
