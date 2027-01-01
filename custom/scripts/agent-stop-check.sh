#!/usr/bin/env bash
# The Stop hook of a model round of the upstream sync: a SCRIPT, not a model, decides whether the agent may end its turn. When it tries to,
# this runs the cheap deterministic checks it is already allowed to run, in order, and refuses the stop with a short reason while one is red:
#   1 conflict-markers  no conflict marker and no misused DELETE-THIS-FILE in the files the round may edit (files.tsv)
#   2 lint-caps         the oxlint line caps of those files (lint-caps.mjs, the same estimate as the `lint-caps` gate)
#   3 lint              `pnpm exec oxlint` on the code files the round may edit and has changed (skipped without dependencies)
#   4 typecheck         `pnpm tc` (skipped when the sandbox has no dependencies); only errors in files the round may edit block, because
#                       the model cannot fix the others and a round must not burn its turns on them
# files.tsv of a REPAIR round also holds every editable file of the new release (kind `release`, about 30000 lines, see allowed_edit_tsv in
# lib.sh). Groups 1 to 3 look only at the short kinds (conflicted, owned, moved, new) and at the release files and new files the round has
# CHANGED (git diff against HEAD, the candidate, plus untracked files, in the sandbox copy); an untouched upstream file is never read, so the
# check stays fast and cannot block on a file the round did not touch. Group 4 uses the whole list as the scope of a typecheck error: an
# error in an upstream file no customization owns is the round's to fix now, and blocks.
#   5 lost-lines        a repair round that was shown vanished-lines entries (lost-files.txt) must end with a report that holds a
#                       `LOST-LINES <file>: ...` line for each of them (any verdict: the decision is the model's, nothing checks the claim
#                       afterwards). The text is the `last_assistant_message` the CLI puts in the hook's JSON; a CLI that does not send it skips the check.
#                       Without this a small model skips the lines instead of looking at what vanished (v1.4.278, v1.4.280).
#   6 unit              the unit test files that were red in the previous unit check (unit-tests.txt), through the sandbox's vitest. It has its OWN
#                       budget (below); out of time is a skip, never a block.
#   7 e2e               the Playwright specs that were red in the previous macOS e2e check (e2e-specs.txt, prepared by agent-round.sh) run through the
#                       root-owned wrapper agent-e2e (Linux, Xvfb: a proxy for the macOS check). Only when every group above is green or waived, the
#                       wrapper is installed and Xvfb exists. RED (or a build that fails, NOT RUN) blocks with the wrapper's digest; a run that hit its
#                       time limit allows the stop (check-timeout). It has its OWN budget (below): the minutes it takes never count against the 1200 s
#                       of the cheap checks. A stop that is blocked here counts against the same block limit and the same no-progress waiver.
# It stops at the first red group and blocks with `{"decision":"block","reason":...}` on stdout (Claude Code feeds the reason back and the
# turn goes on); a green run prints nothing and allows the stop. A green stop check is NOT the gates: they still decide.
#
# Runs inside the sandbox as the sandbox user, in the sandbox copy of the tree, installed root-owned by `agent-sandbox.sh setup` together
# with lib.sh, gate-details.sh, lint-caps.mjs, files.tsv, unit-tests.txt and hook.conf (all next to this file; the model cannot edit them). Claude Code runs it
# through the root-owned managed settings file (see agent-sandbox.sh: --settings hooks are switched off by --safe-mode, managed ones are not).
# No network call, no secret: the key stays with the runner user behind the proxy.
#
# Bounds, all enforced here, state in $STATE_DIR/state.json (sandbox-writable, never in the repo):
#   AGENT_STOP_MAX_BLOCKS      at most this many blocks per round (default 6, below the 8 consecutive blocks after which Claude Code itself
#                              overrides a hook)
#   AGENT_STOP_BUDGET_SECONDS  the total time all runs of this hook may use per round (default 1200)
#   AGENT_STOP_CHECK_TIMEOUT   the limit of one `pnpm tc` (default 600; cut to what is left of the budget)
#   AGENT_STOP_UNIT_BUDGET_SECONDS  the total time the unit group may use per round (default 900), kept apart too; AGENT_STOP_UNIT_TIMEOUT
#                              limits one run (default 420)
#   AGENT_STOP_E2E_BUDGET_SECONDS  the total time the e2e group may use per round (default 1800: two full runs), kept apart from the budget above
#   AGENT_STOP_E2E_TIMEOUT     the limit of one wrapper run (default 900, cut to what is left of its budget); with less than
#                              AGENT_STOP_E2E_MIN_SECONDS (300) of that budget left the group is not run (outcome time-budget)
# The hook's own timeout (managed settings) is 2400 s: one run of oxlint (300), `pnpm tc` (600), vitest (420) and the wrapper (900), and room.
# A group that fails with the very same output right after a block (the model tried and nothing changed) is waived: the next group runs and the
# stop is allowed at the end with the outcome `no-progress`. When a bound is reached the stop is allowed and ONE line in stop-hook.log says
# why. FAIL OPEN: any internal error (a missing tool, an unreadable file, a broken state file) allows the stop; this script always exits 0.
# Outcome words (state.json `outcome`, read by agent-round.sh run): green, block-cap, time-budget, check-timeout, no-progress, out-of-scope,
# hook-error, and `block` while the last decision was a block.
set -euo pipefail

HOOK_DIR="$(cd "$(dirname "$0")" && pwd -P)" # physical: lint-caps.mjs only runs when its own path has no symlink in it
DECIDED=0
STATE_DIR=""
STATE_FILE=""
S_JSON='{}'
HB_PID=""

# Every way out is exit 0: a block is the JSON on stdout, never an exit code (exit 2 would block too). An error before a decision is
# recorded as hook-error, best effort, and the stop is allowed.
on_exit() {
  local rc=$?
  trap - EXIT
  [ -z "$HB_PID" ] || kill "$HB_PID" 2>/dev/null || true
  if [ "$rc" -ne 0 ] && [ "$DECIDED" -eq 0 ] && [ -n "$STATE_FILE" ]; then
    { printf '{"calls":1,"blocks":0,"spent_s":0,"outcome":"hook-error","groups":[],"waived":[],"sigs":{}}\n' > "$STATE_FILE.tmp" && mv -f "$STATE_FILE.tmp" "$STATE_FILE" \
      && printf '%s allow (hook-error): the hook failed with exit %s\n' "$(date -u +%H:%M:%S)" "$rc" >> "$STATE_DIR/stop-hook.log"; } 2>/dev/null || true
  fi
  exit 0
}
trap on_exit EXIT

# shellcheck source=lib.sh
. "$HOOK_DIR/lib.sh"
# shellcheck source=gate-details.sh
. "$HOOK_DIR/gate-details.sh"
# shellcheck source=lost-lines-claims.sh
. "$HOOK_DIR/lost-lines-claims.sh"

conf_get() { awk -F= -v k="$1" '$1 == k { sub(/^[^=]*=/, ""); print; exit }' "$HOOK_DIR/hook.conf"; }
num_or() { case "$1" in '' | *[!0-9]*) printf '%s' "$2" ;; *) printf '%s' "$1" ;; esac; }
with_timeout() { # SECONDS CMD...
  local secs="$1"; shift
  if command -v timeout >/dev/null 2>&1; then timeout -k 10 "$secs" "$@"
  elif command -v gtimeout >/dev/null 2>&1; then gtimeout -k 10 "$secs" "$@"
  else "$@"; fi
}

# The managed settings that register this script apply to EVERY `claude` on the machine. Only the sandbox user's runs are ours: anyone else
# (for example the round's CLI running as the runner user, in the real tree and with the key in its environment, when the sandbox step died after
# the install) gets a silent allow before anything runs: no check, no `pnpm tc`, nothing written.
RUN_AS="$(conf_get RUN_AS)"
if [ -n "$RUN_AS" ] && [ "$(id -un)" != "$RUN_AS" ]; then DECIDED=1; exit 0; fi

STATE_DIR="$(conf_get STATE_DIR)"
[ -n "$STATE_DIR" ] && [ -d "$STATE_DIR" ] || exit 1
STATE_FILE="$STATE_DIR/state.json"
# A heartbeat for the round's stall watchdog (agent-round.sh run): the checks below are silent in the CLI's transcript for minutes (`pnpm tc` takes up to
# 600 s), which is no stall. The loop ends with this script, however it ends (it checks for its parent), and holds none of the hook's pipes.
HOOK_PID=$$
( while kill -0 "$HOOK_PID" 2>/dev/null; do printf 'stop %s\n' "$(date +%s)" >> "$STATE_DIR/heartbeat" 2>/dev/null || true; sleep "${AGENT_HEARTBEAT_EVERY:-30}"; done ) < /dev/null > /dev/null 2>&1 &
HB_PID=$!
disown "$HB_PID" 2>/dev/null || true
DEPS="$(conf_get DEPS)"
UPSTREAM="$(conf_get UPSTREAM)"
MAX_BLOCKS="$(num_or "${AGENT_STOP_MAX_BLOCKS:-}" 6)"
BUDGET="$(num_or "${AGENT_STOP_BUDGET_SECONDS:-}" 1200)"
CHECK_TIMEOUT="$(num_or "${AGENT_STOP_CHECK_TIMEOUT:-}" 600)"
E2E_WRAPPER="$(conf_get E2E_WRAPPER)"
E2E_BUDGET="$(num_or "${AGENT_STOP_E2E_BUDGET_SECONDS:-}" 1800)"
E2E_TIMEOUT="$(num_or "${AGENT_STOP_E2E_TIMEOUT:-}" 900)"
E2E_MIN="$(num_or "${AGENT_STOP_E2E_MIN_SECONDS:-}" 300)"
E2E_SPECS_FILE="$HOOK_DIR/e2e-specs.txt"
UNIT_TESTS_FILE="$HOOK_DIR/unit-tests.txt"
UNIT_BUDGET="$(num_or "${AGENT_STOP_UNIT_BUDGET_SECONDS:-}" 900)" # its own, like e2e: a slow suite must not use up the cheap checks' budget
UNIT_TIMEOUT="$(num_or "${AGENT_STOP_UNIT_TIMEOUT:-}" 420)"
UNIT_ELAPSED=0
E2E_ELAPSED=0 # the seconds of this run that the wrapper took: charged to the e2e budget, not to the budget of the cheap checks
FILES_TSV="$HOOK_DIR/files.tsv"
CHECK_TSV="$FILES_TSV" # the files groups 1 and 2 read: files.tsv itself, or (a repair round) its short kinds plus what changed, see prepare_scope
SCOPE_TXT=""           # every path a typecheck error may be in, one per line
HAS_RELEASE=0

sj() { S_JSON="$(jq -c "$@" <<<"$S_JSON")"; }
save_state() { printf '%s\n' "$S_JSON" > "$STATE_FILE.tmp" && mv -f "$STATE_FILE.tmp" "$STATE_FILE"; }
note() { printf '%s %s\n' "$(date -u +%H:%M:%S)" "$1" >> "$STATE_DIR/stop-hook.log"; }

# upstream_has PATH: is PATH a file of the new release? Trees only, no blob fetch. Unknown counts as no.
upstream_has() {
  local out
  [ -n "$UPSTREAM" ] || return 1
  out="$(GIT_NO_LAZY_FETCH=1 git ls-tree "$UPSTREAM" -- "$1" 2>/dev/null)" || return 1
  case "$out" in *" blob "*) return 0 ;; esac
  return 1
}

# sentinel_legit KIND PATH: a file that holds only DELETE-THIS-FILE, and that sync-merge.sh finish will remove (0), or that it would NOT
# honour (1): a content conflict, or a file upstream has outside a modify/delete conflict.
sentinel_legit() {
  case "$1" in
    content | both-added) return 1 ;;
    owned | moved | release | failing-test) if upstream_has "$2"; then return 1; fi ;;
  esac
  return 0
}

marker_hit() { # KIND PATH
  if grep -a -q -E '^(<<<<<<<|>>>>>>>|\|\|\|\|\|\|\|)( |$)' -- "$2"; then return 0; fi
  case "$1" in content | both-added) if grep -a -q -E '^=======[[:space:]]*$' -- "$2"; then return 0; fi ;; esac
  return 1
}

# A check sets CHECK to pass | fail | timeout | budget | oos (red, but only outside the files the round may edit) | skip, and for fail FAIL_TEXT.
CHECK=pass
FAIL_TEXT=""
FAIL_SIG="" # a check whose text changes from run to run (a timing, a path) sets this to a stable signature of the failure

check_conflict_markers() {
  local kind p bad="" n=0
  CHECK=pass; FAIL_TEXT=""
  while IFS="$(printf '\t')" read -r kind p; do
    [ -n "$p" ] && [ -f "$p" ] && [ ! -L "$p" ] || continue
    if is_delete_request "$p"; then
      if ! sentinel_legit "$kind" "$p"; then bad="$bad
- $p: holds only $DELETE_SENTINEL, but this file cannot be deleted (upstream still has it, or it is a content conflict): put the real resolved content back"; n=$((n + 1)); fi
    elif marker_hit "$kind" "$p"; then
      bad="$bad
- $p: still holds conflict marker lines (<<<<<<<, |||||||, ======= or >>>>>>>)"; n=$((n + 1))
    fi
    [ "$n" -lt 40 ] || break
  done < "$CHECK_TSV"
  if [ -n "$bad" ]; then CHECK=fail; FAIL_TEXT="$(printf '%s\n' "$bad" | sed '/^$/d')"; fi
}

check_lint_caps() {
  local p kind json over
  CHECK=pass; FAIL_TEXT=""
  json="$(
    while IFS="$(printf '\t')" read -r kind p; do
      [ -n "$p" ] && [ -f "$p" ] && [ ! -L "$p" ] || continue
      if is_delete_request "$p"; then continue; fi
      printf '%s\0' "$p"
    done < "$CHECK_TSV" | with_timeout 60 xargs -r -0 node "$HOOK_DIR/lint-caps.mjs" | jq -s -c 'map(.over) | add // []'
  )"
  over="$(jq -r '.[] | "- \(.path): \(.lines) lines, the cap is \(.cap)"' <<<"$json")"
  if [ -n "$over" ]; then CHECK=fail; FAIL_TEXT="$(printf '%s\n' "$over" | trunc_bytes 3000)"; fi
}

# list_changes: what differs from HEAD (the candidate the round started from, or our side of the merge) and the new files, into $STATE_DIR. A git
# that cannot say (a blobless clone that needs the network) leaves both lists empty: nothing is then checked by them, never wrongly blocked.
list_changes() {
  { GIT_NO_LAZY_FETCH=1 git -c core.fsmonitor=false diff --no-renames --name-only -z HEAD 2>/dev/null || true; } | tr '\0' '\n' > "$STATE_DIR/changed.txt"
  { GIT_NO_LAZY_FETCH=1 git -c core.fsmonitor=false ls-files -z --others --exclude-standard 2>/dev/null || true; } | tr '\0' '\n' > "$STATE_DIR/untracked.txt"
}

# check_lint: oxlint, the command of the lint gate, on the code files the round may edit and has changed.
check_lint() {
  local p log rc=0 errs list="$STATE_DIR/lint.list"
  CHECK=pass; FAIL_TEXT=""; FAIL_SIG=""
  if [ "$DEPS" != 1 ]; then CHECK=skip; return 0; fi
  list_changes
  : > "$list"
  while IFS= read -r p; do
    case "$p" in *.ts | *.tsx | *.js | *.jsx | *.mjs | *.cjs | *.mts | *.cts) ;; *) continue ;; esac
    if [ -f "$p" ] && [ ! -L "$p" ] && ! is_delete_request "$p"; then printf '%s\0' "$p" >> "$list"; fi
  done < <(cat "$STATE_DIR/changed.txt" "$STATE_DIR/untracked.txt" | awk -F'\t' 'NR == FNR { may[$2] = 1; next } ($0 in may)' "$CHECK_TSV" -)
  [ -s "$list" ] || return 0
  log="$(mktemp "$STATE_DIR/lint.XXXXXX")"
  with_timeout 300 xargs -0 pnpm exec oxlint < "$list" > "$log" 2>&1 || rc=$?
  if [ "$rc" -eq 0 ]; then rm -f "$log"; return 0; fi
  errs="$(gate_details_clean < "$log" | gate_details_oxlint)" || errs=""
  rm -f "$log"
  if [ -z "$errs" ]; then CHECK=oos; FAIL_TEXT="pnpm exec oxlint exited $rc without a diagnostic"; return 0; fi
  CHECK=fail
  FAIL_TEXT="pnpm exec oxlint reports errors in files you changed:
$(printf '%s\n' "$errs" | trunc_bytes 3500)"
}

# check_unit: the unit test files that were red in the previous unit gate, through the sandbox's vitest. Out of time is a skip, never a block.
check_unit() {
  local p log rc=0 t0 spent remaining limit red
  local -a tests=()
  CHECK=pass; FAIL_TEXT=""; FAIL_SIG=""
  [ "$DEPS" = 1 ] && [ -s "$UNIT_TESTS_FILE" ] || { CHECK=skip; return 0; }
  while IFS= read -r p; do
    if [ -f "$p" ] && [ ! -L "$p" ] && ! is_delete_request "$p"; then tests+=("$p"); fi
  done < "$UNIT_TESTS_FILE"
  [ "${#tests[@]}" -gt 0 ] || { CHECK=skip; return 0; }
  spent="$(jq -r '(.unit_spent_s // 0) | if type == "number" then floor else 0 end' <<<"$S_JSON")"
  remaining=$((UNIT_BUDGET - spent))
  if [ "$remaining" -lt 30 ]; then CHECK=skip; note "check unit: its time budget is used up"; return 0; fi
  limit="$UNIT_TIMEOUT"; if [ "$remaining" -lt "$limit" ]; then limit="$remaining"; fi
  log="$(mktemp "$STATE_DIR/unit.XXXXXX")"
  t0="$(date +%s)"
  with_timeout "$limit" pnpm exec vitest run --config config/vitest.config.ts --maxWorkers=2 "${tests[@]}" > "$log" 2>&1 < /dev/null || rc=$?
  UNIT_ELAPSED=$(($(date +%s) - t0))
  sj --argjson s $((spent + UNIT_ELAPSED)) '.unit_spent_s = $s'
  if [ "$rc" -eq 0 ]; then rm -f "$log"; return 0; fi
  if { [ "$rc" -eq 124 ] || [ "$rc" -eq 137 ] || [ "$rc" -eq 143 ]; } && [ "$UNIT_ELAPSED" -ge $((limit - 1)) ]; then
    rm -f "$log"; CHECK=skip; note "check unit: ${#tests[@]} test file(s) did not finish in ${limit}s"; return 0
  fi
  # The failed tests' names, without durations, are the signature of the failure.
  red="$(gate_details_clean < "$log" | { grep -E '^ FAIL ' || true; } | sed -E 's/ [0-9.]+ ?m?s$//' | LC_ALL=C sort -u)"
  if [ -z "$red" ]; then rm -f "$log"; CHECK=oos; FAIL_TEXT="vitest exited $rc without a failed test (a tool failure the model cannot fix)"; return 0; fi
  FAIL_SIG="$(sig_of "$red")"
  CHECK=fail
  FAIL_TEXT="unit test files that failed in the previous check still fail:
$(gate_details unit "$log" | trunc_bytes 3500)"
  rm -f "$log"
}

check_typecheck() {
  local log rc=0 limit remaining t0 files errs inscope="" f
  CHECK=pass; FAIL_TEXT=""
  if [ "$DEPS" != 1 ]; then CHECK=skip; return 0; fi
  remaining=$((BUDGET - S_SPENT - ($(date +%s) - START)))
  if [ "$remaining" -lt 10 ]; then CHECK=budget; return 0; fi
  limit="$CHECK_TIMEOUT"; if [ "$remaining" -lt "$limit" ]; then limit="$remaining"; fi
  log="$(mktemp "$STATE_DIR/tc.XXXXXX")"
  t0="$(date +%s)"
  with_timeout "$limit" pnpm tc > "$log" 2>&1 < /dev/null || rc=$?
  if [ "$rc" -eq 0 ]; then rm -f "$log"; return 0; fi
  if { [ "$rc" -eq 124 ] || [ "$rc" -eq 137 ] || [ "$rc" -eq 143 ]; } && [ $(($(date +%s) - t0)) -ge $((limit - 1)) ]; then
    rm -f "$log"; CHECK=timeout; FAIL_TEXT="typecheck"; return 0
  fi
  files="$(gate_details_clean < "$log" | perl -ne 'if (/^(?:\[[^\]]*\]\s*)?(.*?)\(\d+,\d+\): error TS\d+/) { print "$1\n" } elsif (/^(?:\[[^\]]*\]\s*)?(.*?):\d+:\d+ - error TS\d+/) { print "$1\n" }' | LC_ALL=C sort -u)"
  if [ -z "$files" ]; then
    rm -f "$log"; CHECK=oos; FAIL_TEXT="pnpm tc exited $rc without a TypeScript error line (a tool failure the model cannot fix)"; return 0
  fi
  while IFS= read -r f; do
    f="${f#./}"; f="${f#"$PWD"/}"
    [ -n "$f" ] || continue
    # A file the round is dropping with the delete marker is not an error it can fix (tsc complains about those).
    if [ -f "$f" ] && is_delete_request "$f"; then continue; fi
    if grep -q -x -F -- "$f" "$SCOPE_TXT" || grep -q -F -- "/$f" "$SCOPE_TXT"; then inscope="$inscope $f"; fi
  done <<<"$files"
  if [ -z "$inscope" ]; then
    rm -f "$log"; CHECK=oos; FAIL_TEXT="pnpm tc is red, but only in files this round may not edit"; return 0
  fi
  errs="$(gate_details typecheck "$log" | trunc_bytes 3500)"
  rm -f "$log"
  CHECK=fail
  FAIL_TEXT="pnpm tc reports errors in files you may edit:$(printf '%s' "$inscope" | trunc_bytes 600)
$errs"
}

check_lost_lines() {
  local claims missing
  CHECK=pass; FAIL_TEXT=""
  [ -s "$HOOK_DIR/lost-files.txt" ] || return 0
  # No message in the JSON (an older CLI, or no stdin): there is nothing to judge, and a missing field is never a reason to refuse a stop.
  if ! jq -e '(.last_assistant_message | type) == "string"' <<<"$HOOK_INPUT" >/dev/null 2>&1; then CHECK=skip; return 0; fi
  # The same lines agent-round.sh run stores as `lost_lines`.
  claims="$(jq -r '.last_assistant_message' <<<"$HOOK_INPUT" | LC_ALL=C tr -d '\000-\010\013\014\016-\037' | { grep -a -E '^[[:space:]]*LOST-LINES [^ ]+: ' || true; } | sed -E 's/^[[:space:]]+//')"
  missing="$(unaccounted_files "$HOOK_DIR/lost-files.txt" <(printf '%s\n' "$claims") any)" || { CHECK=skip; return 0; }
  if [ -n "$missing" ]; then
    CHECK=fail
    FAIL_TEXT="your last message has no LOST-LINES line for these files:
$(printf '%s\n' "$missing" | sed 's/^/- /' | trunc_bytes 3000)"
  fi
}

# check_e2e: run the specs that were red in the previous macOS check through agent-e2e. Skipped (never a block) when there is nothing to run it on: no
# list, no wrapper, no Xvfb, a refusal of the wrapper (exit 2), or any exit code it does not know.
check_e2e() {
  local -a specs=()
  local p remaining limit out="" rc=0 t0 spent first tsv
  CHECK=pass; FAIL_TEXT=""; FAIL_SIG=""
  [ -s "$E2E_SPECS_FILE" ] && [ -n "$E2E_WRAPPER" ] && [ -x "$E2E_WRAPPER" ] || { CHECK=skip; return 0; }
  command -v xvfb-run >/dev/null 2>&1 || { CHECK=skip; return 0; }
  while IFS= read -r p; do
    case "$p" in tests/e2e/*.spec.ts) [ "${#specs[@]}" -ge 8 ] || specs+=("$p") ;; esac
  done < "$E2E_SPECS_FILE"
  [ "${#specs[@]}" -gt 0 ] || { CHECK=skip; return 0; }
  spent="$(jq -r '(.e2e_spent_s // 0) | if type == "number" then floor else 0 end' <<<"$S_JSON")"
  remaining=$((E2E_BUDGET - spent))
  if [ "$remaining" -lt "$E2E_MIN" ]; then CHECK=budget; return 0; fi
  limit="$E2E_TIMEOUT"; if [ "$remaining" -lt "$limit" ]; then limit="$remaining"; fi
  note "check e2e: running ${#specs[@]} spec file(s) through agent-e2e, limit ${limit}s (e2e budget used so far ${spent}s of ${E2E_BUDGET}s)"
  t0="$(date +%s)"
  out="$(AGENT_E2E_TIMEOUT="$limit" "$E2E_WRAPPER" "${specs[@]}" 2> /dev/null < /dev/null | trunc_bytes 12000)" || rc=$?
  E2E_ELAPSED=$(($(date +%s) - t0))
  sj --argjson s $((spent + E2E_ELAPSED)) '.e2e_spent_s = $s | .e2e_runs = ((.e2e_runs // 0) + 1)'
  first="${out%%$'\n'*}"
  case "$rc" in
    0) return 0 ;;
    1 | 3)
      case "$first" in *"TIMED OUT"*) CHECK=timeout; FAIL_TEXT="e2e"; return 0 ;; esac
      CHECK=fail
      FAIL_TEXT="$(printf '%s\n' "$out" | trunc_bytes 3800)"
      # The signature of the failure, for the no-progress waiver. The digest cannot be signed as it is: Playwright prints a duration on its totals
      # (`2 failed, 29 passed (17.0m)`) and the call log counts retries, so it differs on every run of the same failure. The wrapper's failures.tsv
      # lists each failed test as its spec, title, first error line and failing source line, and nothing that changes between two runs; the line and
      # column of the test are left out, because an edit above it moves them. A test that gets past its first red assertion and fails at the next one
      # has another source line: that is progress, not a repeat. Without that file (a build that failed: NOT RUN) the digest is signed with its
      # timings removed.
      tsv="$STATE_DIR/e2e/last-failures.tsv"
      if [ -f "$tsv" ] && [ ! -L "$tsv" ] && [ -s "$tsv" ]; then
        FAIL_SIG="$(trunc_bytes 65536 < "$tsv" | sed -E 's/^([^:[:space:]]+):[0-9]+:[0-9]+/\1/' | LC_ALL=C sort | cksum | tr -d ' ')"
      else
        FAIL_SIG="$(sig_of "$(printf '%s\n' "$out" | sed -E -e '/^# elapsed/d' -e 's/\([0-9.]+(ms|s|m|h)\)//g')")"
      fi
      ;;
    *) CHECK=skip ;;
  esac
}

sig_of() { printf '%s' "$1" | cksum | tr -d ' ' ; }

# prepare_scope: set CHECK_TSV and SCOPE_TXT (see the header). No loop here walks files.tsv line by line: it is cut, awk'ed and looked up in bulk.
prepare_scope() {
  local changed="$STATE_DIR/changed.txt" untracked="$STATE_DIR/untracked.txt" p
  SCOPE_TXT="$STATE_DIR/scope.txt"
  cut -f2 "$FILES_TSV" > "$SCOPE_TXT"
  if awk -F'\t' '$1 == "release" { found = 1 } END { exit found ? 0 : 1 }' "$FILES_TSV"; then HAS_RELEASE=1; else return 0; fi
  CHECK_TSV="$STATE_DIR/check.tsv"
  list_changes
  {
    awk -F'\t' '$1 != "release"' "$FILES_TSV"
    awk -F'\t' 'NR == FNR { if ($1 == "release") rel[$2] = 1; next } ($0 in rel) { print "release\t" $0 }' "$FILES_TSV" "$changed"
    while IFS= read -r p; do
      [ -n "$p" ] && [ -f "$p" ] && [ ! -L "$p" ] || continue
      if repair_new_file_path_ok "$p"; then printf 'new\t%s\n' "$p"; fi
    done < "$untracked"
  } > "$CHECK_TSV"
  # A new file the round added is in scope for the typecheck too.
  awk -F'\t' '$1 == "new" { print $2 }' "$CHECK_TSV" >> "$SCOPE_TXT"
}

START="$(date +%s)"
HOOK_INPUT="$(cat || true)" # the CLI's JSON on stdin. Only last_assistant_message is read: the cwd of the session can be anywhere, the files to check are the sandbox copy's
REPO="$(conf_get REPO)"
[ -n "$REPO" ] && [ -d "$REPO" ] || exit 1
cd "$REPO"

if [ -s "$STATE_FILE" ]; then S_JSON="$(jq -c . "$STATE_FILE")"; fi
S_CALLS="$(jq -r '(.calls // 0) | if type == "number" then floor else 0 end' <<<"$S_JSON")"
S_BLOCKS="$(jq -r '(.blocks // 0) | if type == "number" then floor else 0 end' <<<"$S_JSON")"
S_SPENT="$(jq -r '(.spent_s // 0) | if type == "number" then floor else 0 end' <<<"$S_JSON")"
S_CALLS=$((S_CALLS + 1))
sj --argjson c "$S_CALLS" --argjson b "$S_BLOCKS" '.calls = $c | .blocks = $b | .groups = (.groups // []) | .waived = (.waived // []) | .sigs = (.sigs // {})'

finish_state() { # OUTCOME: the time this run took is added to the budget
  sj --arg o "$1" --argjson s $((S_SPENT + $(date +%s) - START - E2E_ELAPSED - UNIT_ELAPSED)) '.outcome = $o | .spent_s = $s'
  save_state
}
allow() { # OUTCOME WHY
  finish_state "$1"
  note "allow ($1) at call $S_CALLS: $2; blocks $S_BLOCKS/$MAX_BLOCKS, hook time $(jq -r .spent_s <<<"$S_JSON")s/${BUDGET}s"
  DECIDED=1
}

if [ "$S_BLOCKS" -ge "$MAX_BLOCKS" ]; then allow block-cap "the limit of $MAX_BLOCKS blocks is reached; the checks were not run"; exit 0; fi
if [ "$S_SPENT" -ge "$BUDGET" ]; then allow time-budget "the time budget of ${BUDGET}s for all stop checks is used up; the checks were not run"; exit 0; fi

prepare_scope
result=green
for g in conflict_markers lint_caps lint typecheck lost_lines unit e2e; do
  name="${g//_/-}"
  if jq -e --arg g "$name" '.waived | index($g)' <<<"$S_JSON" >/dev/null; then result=no-progress; continue; fi
  CHECK=pass; FAIL_TEXT=""; FAIL_SIG=""
  "check_$g"
  case "$CHECK" in
    pass | skip) ;;
    oos) if [ "$result" = green ]; then result="out-of-scope"; fi; note "check $name: $FAIL_TEXT" ;;
    timeout) allow check-timeout "$name hit its time limit; not blocking on a check that cannot finish"; exit 0 ;;
    budget) allow time-budget "too little of the time budget is left to run $name (the cheap checks have ${BUDGET}s, e2e ${E2E_BUDGET}s with at least ${E2E_MIN}s per run); the check was not run"; exit 0 ;;
    fail)
      sig="${FAIL_SIG:-$(sig_of "$FAIL_TEXT")}"
      if [ "$(jq -r --arg g "$name" '.sigs[$g] // ""' <<<"$S_JSON")" = "$sig" ]; then
        # The same failure right after a block: the model tried and nothing changed. Do not keep refusing the stop for it, and do not let
        # it hide the checks after it.
        sj --arg g "$name" '.waived += [$g]'
        note "check $name: unchanged after the last block; waived (no progress)"
        result=no-progress
        continue
      fi
      S_BLOCKS=$((S_BLOCKS + 1))
      sj --arg g "$name" --arg sig "$sig" --argjson b "$S_BLOCKS" '.blocks = $b | .groups += [$g] | .sigs[$g] = $sig'
      finish_state block
      note "block $S_BLOCKS/$MAX_BLOCKS ($name) at call $S_CALLS"
      reason="STOP CHECK (block $S_BLOCKS of $MAX_BLOCKS): $name is red, so you may not stop yet. This is an automatic check, not a person; it ran the same command the real checks run.
$FAIL_TEXT
"
      case "$g" in
        conflict_markers) reason="${reason}Fix each file listed (every marker line must go; delete a file only with the delete marker where the task allows it), then finish again." ;;
        lint_caps)
          if [ "$HAS_RELEASE" = 1 ]; then
            reason="${reason}Bring each file under its cap: for a file of upstream's, put the logic you added into a NEW file under src/ with a concrete name (never helpers, utils or common) and keep only a short import and call in the upstream file; for the others merge duplicated lines and remove dead code. Then run pnpm exec oxfmt --write on every file you touched. If you cannot get under the cap after an honest try, finish again unchanged and say so in your report."
          else
            reason="${reason}Bring each file under its cap without splitting it or dropping behaviour: merge duplicated lines and remove dead code, then run pnpm exec oxfmt --write on it. If you cannot get under the cap after an honest try, finish again unchanged and say so in your report."
          fi ;;
        lint) reason="${reason}Fix them (run pnpm exec oxlint on those files to see them again), then finish." ;;
        unit) reason="${reason}Run pnpm exec vitest run <file> --maxWorkers=2, fix the code (change a test only where one of our customizations changes the behaviour it asserts, and never remove an assertion or skip it), then finish. If the failure is not something your edits can fix, say so in your report and finish again: a failure that does not change is waived." ;;
        lost_lines) reason="${reason}Your report is checked by a script. Put your FINAL message (the report) in this exact shape, one line per file above, each line starting at the beginning of a line with no bullet and no backticks: LOST-LINES <file>: restored in <path> | already provided by <path> | left, because <reason>. Copy <file> letter for letter from the list above, never from memory. Read upstream's new file first and decide; do not write a line you have not checked." ;;
        e2e) reason="${reason}These Playwright specs failed in the previous check on macOS and are still red when run here (Linux under Xvfb, a proxy for it). A spec is one long test with many steps and only its FIRST red assertion is shown: search the WHOLE spec file and its helpers for every place that makes the same assumption, fix them all in one change, run agent-e2e on the specs yourself, then finish again. If what is left is only a Linux layout, scroll or focus difference that your edits cannot have caused, say so in your report (name the spec and the assertion) and finish again: a failure that does not change is waived." ;;
        typecheck) reason="${reason}Fix these errors in the files you may edit (for a missing import, find where upstream defines it), run pnpm tc again, then finish. If an error is outside what you may edit, say so in your report." ;;
      esac
      DECIDED=1
      jq -n -c --arg r "$(printf '%s' "$reason" | trunc_bytes 5000)" '{decision: "block", reason: $r}'
      exit 0
      ;;
  esac
done
allow "$result" "every check passed or was waived"
exit 0
