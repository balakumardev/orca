#!/usr/bin/env bash
# Test for agent-stop-check.sh, the Stop hook of the sync's model rounds, installed the way agent-sandbox.sh installs it (the real installer,
# with the privilege changes switched off): what each red group says, that a green run is silent, every bound (block cap, time budget, per-check
# timeout, no progress), that it fails open on any internal error and NEVER exits 2 (which would block), and what the installer registers.
# Group 5 is the broad scope of a repair round (files.tsv lists the whole release as kind `release`, about 30000 lines): the list is read in bulk
# and fast, markers and line caps are checked only in the release files the round CHANGED and in new files under src/, a typecheck error in a
# release file blocks, and nothing is checked when git cannot say what changed.
# Run: bash custom/scripts/test/test-agent-stop-check.sh   (needs git, jq, node, perl; a stub pnpm; no network; macOS or Linux)
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
scripts="${SCRIPTS_DIR:-$(cd "$here/.." && pwd)}"
for tool in git jq node perl; do command -v "$tool" >/dev/null 2>&1 || { echo "missing tool: $tool"; exit 2; }; done
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid
unset GITHUB_OUTPUT GITHUB_STEP_SUMMARY AGENT_STOP_MAX_BLOCKS AGENT_STOP_BUDGET_SECONDS AGENT_STOP_CHECK_TIMEOUT
fails=0
ok() { printf 'ok   %s\n' "$1"; }
bad() { printf 'FAIL %s\n' "$1"; fails=$((fails + 1)); }
check() { local name="$1"; shift; if "$@" >/dev/null 2>&1; then ok "$name"; else bad "$name"; fi; }

repo="$tmp/sb/repo"; out="$tmp/out"; stubs="$tmp/stubs"; tc="$tmp/tc"
mkdir -p "$repo/src" "$out" "$stubs" "$tc"
(
  cd "$repo"
  git init -q -b main .
  printf 'export const a = 1\n' > src/a.ts
  printf 'export const b = 1\n' > src/b.ts
  printf '{"name":"x"}\n' > .oxlintrc.json
  git add -A && git commit -q -m upstream
)
up="$(git -C "$repo" rev-parse HEAD)"

# The stub pnpm: `pnpm tc` behaves as $tc/mode says and counts its calls.
cat > "$stubs/pnpm" <<'S'
#!/usr/bin/env bash
if [ "${1:-} ${2:-}" = "exec oxlint" ]; then
  shift 2; echo "$*" >> "$TC_DIR/lint-calls"
  case "$(cat "$TC_DIR/lint-mode" 2>/dev/null || echo green)" in
    red) printf '  x eslint(no-debugger): `debugger` statement is not allowed\n   ,-[src/a.ts:2:1]\nFound 0 warnings and 1 error.\nFinished in %sms on 1 file.\n' "$RANDOM"; exit 1 ;;
    crash) echo "Command \"oxlint\" not found"; exit 254 ;;
    *) exit 0 ;;
  esac
fi
if [ "${1:-} ${2:-}" = "exec vitest" ]; then
  echo "$*" >> "$TC_DIR/unit-calls"
  case "$(cat "$TC_DIR/unit-mode" 2>/dev/null || echo green)" in
    red) printf ' FAIL  src/a.test.ts > adds %sms\nAssertionError: expected 1 to be 2\n Test Files  1 failed (1)\n      Tests  1 failed (1)\n   Duration  %sms\n' "$((RANDOM % 900))" "$RANDOM"; exit 1 ;;
    crash) echo "Error: Cannot find module vitest.config.ts"; exit 1 ;;
    slow) exec sleep 30 ;;
    *) exit 0 ;;
  esac
fi
echo x >> "$TC_DIR/calls"
n="$(wc -l < "$TC_DIR/calls" | tr -d ' ')"
case "$(cat "$TC_DIR/mode")" in
  green) exit 0 ;;
  red-in) printf 'src/a.ts(3,5): error TS2322: Type string is not assignable to type number (call %s).\n' "$n"; exit 2 ;;
  red-same) printf 'src/a.ts(3,5): error TS2322: Type string is not assignable to type number.\n'; exit 2 ;;
  red-out) printf 'src/other.ts(1,1): error TS2304: Cannot find name foo.\n'; exit 2 ;;
  red-b) printf 'src/b.ts(2,1): error TS2322: Type string is not assignable to type number.\n'; exit 2 ;;
  red-new) printf 'src/newfile.ts(1,1): error TS2304: Cannot find name foo.\n'; exit 2 ;;
  red-none) echo "build-workspace-packages failed"; exit 1 ;;
  huge) i=0; while [ "$i" -lt 20000 ]; do i=$((i + 1)); printf 'src/a.ts(%s,1): error TS2322: a long and verbose message that goes on and on and on and on (%s)\n' "$i" "$i"; done; exit 2 ;;
  slow) exec sleep 30 ;;
  slow-red) sleep 2; printf 'src/a.ts(3,5): error TS2322: slow (call %s).\n' "$n"; exit 2 ;;
esac
S
chmod +x "$stubs/pnpm"
# The stub wrapper (stands for agent-e2e): its verdict comes from $E2E_DIR/mode, every call is recorded with the budget it was given.
e2e="$tmp/e2e"; mkdir -p "$e2e"; export E2E_DIR="$e2e" STUB_STATE="$tmp/sb/stop-hook-state"
cat > "$tmp/e2e-stub.sh" <<'S'
#!/usr/bin/env bash
d="$E2E_DIR"
n=$(( $(wc -l < "$d/calls" 2>/dev/null || echo 0) + 1 ))
echo "AGENT_E2E_TIMEOUT=${AGENT_E2E_TIMEOUT:-} $*" >> "$d/calls"
sleep "$(cat "$d/sleep" 2>/dev/null || echo 0)"
case "$(cat "$d/mode")" in
  green) printf 'AGENT-E2E: GREEN. 2 passed: %s\n# elapsed 1s; full log: /x/run-%s/full.log\n' "$*" "$n" ;;
  red) mkdir -p "$STUB_STATE/e2e"
    printf 'tests/e2e/a.spec.ts:%s:5\tsidebar title\tError: expected true, received false\tawait expect(row).toHaveAttribute("aria-selected", "true")\n' "$((10 + n))" > "$STUB_STATE/e2e/last-failures.tsv"
    printf 'AGENT-E2E: RED. 1 failed, 1 passed: %s\n\nplaywright: 1 failed, 1 passed (%s.3s)\n\n1) tests/e2e/a.spec.ts:%s:5 sidebar title\n  Error: expected true, received false\n  > 12 | await expect(row).toHaveAttribute("aria-selected", "true")\n  - %s x locator resolved\n\n# elapsed %ss; full log: /x/run-%s/full.log\n' "$*" "$((n * 7))" "$((10 + n))" "$((n * 3))" "$((n * 7))" "$n"; exit 1 ;;
  red2) mkdir -p "$STUB_STATE/e2e"
    printf 'tests/e2e/a.spec.ts:%s:5\tsidebar title\tError: expected true, received false\tawait expect(other).toHaveText("x")\n' "$((10 + n))" > "$STUB_STATE/e2e/last-failures.tsv"
    printf 'AGENT-E2E: RED. 1 failed, 1 passed: %s\n\nplaywright: 1 failed, 1 passed (%s.1s)\n\n1) tests/e2e/a.spec.ts:%s:5 sidebar title\n  Error: expected true, received false\n  > 40 | await expect(other).toHaveText("x")\n\n# elapsed %ss; full log: /x/run-%s/full.log\n' "$*" "$((n * 7))" "$((10 + n))" "$((n * 7))" "$n"; exit 1 ;;
  red-nofile) rm -f "$STUB_STATE/e2e/last-failures.tsv"
    printf 'AGENT-E2E: RED. 1 failed, 1 passed: %s\n\nplaywright: 1 failed, 1 passed (%s.3s)\n\n1) tests/e2e/a.spec.ts:10:5 sidebar title\n  Error: expected true, received false\n\n# elapsed %ss; full log: /x/run-%s/full.log\n' "$*" "$((n * 7))" "$((n * 7))" "$n"; exit 1 ;;
  notrun) printf 'AGENT-E2E: NOT RUN. No spec ran: the build stage exited with code 1\n\nerror TS2322: Type x\n# elapsed 5s; full log: /x/run-%s/full.log\n' "$n"; exit 3 ;;
  timedout) printf 'AGENT-E2E: TIMED OUT. The time budget of 900s was used up in the playwright stage.\n# elapsed 900s\n'; exit 3 ;;
  refuse) echo "agent-e2e: refused" >&2; exit 2 ;;
esac
S
printf 'green' > "$e2e/mode"
printf '#!/bin/sh\nexec "$@"\n' > "$stubs/xvfb-run"; chmod +x "$stubs/xvfb-run"
export TC_DIR="$tc"
set_tc() { printf '%s' "$1" > "$tc/mode"; : > "$tc/calls"; }
tc_calls() { wc -l < "$tc/calls" | tr -d ' '; }

hook="$tmp/tools/stop-hook/agent-stop-check.sh"; state="$tmp/sb/stop-hook-state"
TAB="$(printf '\t')"
# install_hook DEPS FILES_TSV_BODY (or @FILE: a files.tsv made elsewhere): the real installer, with no privilege change (AGENT_SANDBOX_SUDO=none) and every directory in the temp dir.
install_hook() {
  rm -rf "${tmp:?}/tools" "${tmp:?}/sb/stop-hook-state" "${tmp:?}/etc"
  if [ "${2:0:1}" = "@" ]; then cp "${2:1}" "$out/stop-check-files.tsv"; else printf '%b' "$2" > "$out/stop-check-files.tsv"; fi
  printf '%b' "${3:-}" > "$out/stop-check-lost-files.txt"
  printf '%b' "${4:-}" > "$out/stop-check-e2e-specs.txt"
  printf '%b' "${5:-}" > "$out/stop-check-unit-tests.txt"
  # E2E_STUB=1: the stub agent-e2e is where setup puts the real wrapper ($AGENT_TOOLS_DIR/bin), so the installer wires it into hook.conf
  if [ "${E2E_STUB:-}" = 1 ]; then mkdir -p "$tmp/tools/bin" && cp "$tmp/e2e-stub.sh" "$tmp/tools/bin/agent-e2e" && chmod +x "$tmp/tools/bin/agent-e2e"; fi
  jq -n -c --arg u "$up" '{upstream_sha: $u}' > "$out/sync-facts.json"
  AGENT_SANDBOX_SUDO=none AGENT_TOOLS_DIR="$tmp/tools" AGENT_SANDBOX_DIR="$tmp/sb" AGENT_CLAUDE_MANAGED_DIR="$tmp/etc" SYNC_OUT="$out" \
    bash "$scripts/agent-sandbox.sh" install-stop-hook "$1" > "$tmp/install.json" 2> "$tmp/install.err"
}
# run_hook [ENV=VALUE...]: one stop attempt, as Claude Code makes it (JSON on stdin, cwd = the repo). Sets h_rc and h_out (also in $tmp/h.out).
run_hook() {
  h_rc=0
  h_out="$(cd / && printf '{"cwd":"/","hook_event_name":"Stop","stop_hook_active":false}' | env PATH="$stubs:$PATH" "$@" bash "$hook" 2> "$tmp/hook.err")" || h_rc=$?
  printf '%s' "$h_out" > "$tmp/h.out"
}
# run_hook_msg MESSAGE [ENV=VALUE...]: a stop attempt whose JSON carries the model's last message, as the pinned CLI sends it.
run_hook_msg() {
  local msg="$1"; shift
  h_rc=0
  h_out="$(cd / && jq -n -c --arg m "$msg" '{cwd: "/", hook_event_name: "Stop", stop_hook_active: false, last_assistant_message: $m}' | env PATH="$stubs:$PATH" "$@" bash "$hook" 2> "$tmp/hook.err")" || h_rc=$?
  printf '%s' "$h_out" > "$tmp/h.out"
}
blocked() { [ "$h_rc" = 0 ] && jq -e '.decision == "block"' "$tmp/h.out" >/dev/null 2>&1; }
silent() { [ "$h_rc" = 0 ] && [ -z "$h_out" ]; }
reason_has() { local p; for p in "$@"; do jq -e --arg p "$p" '.reason | contains($p)' "$tmp/h.out" >/dev/null || return 1; done; }
reason_bytes() { jq -r '.reason' "$tmp/h.out" | wc -c | tr -d ' '; }
st() { jq -r "$1" "$state/state.json"; }
log_has() { grep -q -- "$1" "$state/stop-hook.log"; }

echo "the installer"
install_hook 1 "content${TAB}src/a.ts\nowned${TAB}src/b.ts\n"
check "it installs the script, its helpers and its inputs" bash -c "cd '$tmp/tools/stop-hook' && test -x agent-stop-check.sh && test -f lib.sh && test -f gate-details.sh && test -f lint-caps.mjs && test -s files.tsv && test -s hook.conf"
check "the registration is a managed settings file with one Stop command hook pointing at the script" jq -e --arg c "$hook" '.hooks.Stop[0].hooks[0] | .type == "command" and .command == $c and .timeout >= 1300' "$tmp/etc/managed-settings.json"
check "the managed directory holds only that file (no --settings file: --safe-mode would ignore it)" test "$(ls "$tmp/etc")" = managed-settings.json
check "the hook directory and the registration are not writable by group or others" test -z "$(find "$tmp/tools/stop-hook" "$tmp/etc/managed-settings.json" \( -perm -g+w -o -perm -o+w \))"
check "the state directory exists and is the agent's to write" test -d "$state" -a -w "$state"
check "the installer reports itself" jq -e --arg h "$hook" '.installed == true and .hook == $h' "$tmp/install.json"
check "hook.conf names the state directory, the dependency flag, the upstream commit and the sandbox copy it checks" bash -c "grep -qx 'STATE_DIR=$state' '$tmp/tools/stop-hook/hook.conf' && grep -qx 'DEPS=1' '$tmp/tools/stop-hook/hook.conf' && grep -qx 'UPSTREAM=$up' '$tmp/tools/stop-hook/hook.conf' && grep -qx 'REPO=$repo' '$tmp/tools/stop-hook/hook.conf'"
check "with the privilege changes off there is no user to compare with: RUN_AS is empty (the Linux test F2 shows it is agentrun in a real setup)" grep -qx 'RUN_AS=' "$tmp/tools/stop-hook/hook.conf"
mkdir -p "$tmp/etc2"; printf '{"mine":true}\n' > "$tmp/etc2/managed-settings.json"
rc=0; AGENT_SANDBOX_SUDO=none AGENT_TOOLS_DIR="$tmp/tools2" AGENT_SANDBOX_DIR="$tmp/sb2" AGENT_CLAUDE_MANAGED_DIR="$tmp/etc2" SYNC_OUT="$out" bash "$scripts/agent-sandbox.sh" install-stop-hook 1 > "$tmp/install2.json" 2>/dev/null || rc=$?
check "an existing managed settings file is never overwritten: the stop check is reported as not installed" bash -c "test '$rc' = 0 && jq -e '.installed == false and (.why | test(\"already exists\"))' '$tmp/install2.json' && grep -q mine '$tmp/etc2/managed-settings.json' && test ! -e '$tmp/tools2'"

echo "a green run"
install_hook 1 "content${TAB}src/a.ts\nowned${TAB}src/b.ts\n"; set_tc green
run_hook
if silent && [ "$(tc_calls)" = 1 ]; then ok "it is silent, exits 0 and runs pnpm tc once"; else bad "green run: rc=$h_rc out=[$h_out] tc calls $(tc_calls)"; fi
check "state: green after 1 call and 0 blocks" test "$(st '[.outcome, .calls, .blocks] | join(" ")')" = "green 1 0"
check "the round log says why it let go" log_has 'allow (green)'

echo "group 1: conflict markers"
install_hook 1 "content${TAB}src/a.ts\nowned${TAB}src/b.ts\n"; set_tc green
printf 'export const a = 1\n<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> theirs\n' > "$repo/src/a.ts"
run_hook
check "markers in a file the round may edit block the stop with a JSON decision (the hook starts in / and its JSON says cwd /: it checks the copy named in hook.conf, never the session directory)" blocked
check "the reason names the file and the check" reason_has src/a.ts conflict-markers
check "and is short" test "$(reason_bytes)" -lt 1500
check "it stops at the first red group: pnpm tc was not run" test "$(tc_calls)" = 0
check "state: one block, the group is recorded, the outcome is block" test "$(st '[.outcome, .blocks, (.groups | join(","))] | join(" ")')" = "block 1 conflict-markers"
printf 'export const a = 1\n' > "$repo/src/a.ts"
run_hook
check "after the fix the next attempt is allowed (silent)" silent
printf 'title\n=======\ntext\n' > "$repo/src/a.ts"
install_hook 1 "content${TAB}src/a.ts\n"; run_hook
check "a bare ======= line blocks in a content conflict" blocked
install_hook 1 "owned${TAB}src/a.ts\n"; run_hook
check "but not in a file that was never conflicted" silent
printf 'export const a = 1\n' > "$repo/src/a.ts"
printf 'DELETE-THIS-FILE\n' > "$repo/src/gone.ts"
install_hook 1 "content${TAB}src/gone.ts\n"; run_hook
check "the delete marker in a content conflict blocks (the file cannot be deleted)" blocked
install_hook 1 "deleted-by-them${TAB}src/gone.ts\n"; run_hook
check "the delete marker in a modify/delete conflict is the agent's decision and passes" silent
install_hook 1 "owned${TAB}src/b.ts\n"; printf 'DELETE-THIS-FILE\n' > "$repo/src/b.ts"; run_hook
check "the delete marker in a file upstream has blocks (finish would revert it)" blocked
printf 'DELETE-THIS-FILE\n' > "$repo/src/ours-only.ts"
install_hook 1 "owned${TAB}src/ours-only.ts\n"; run_hook
check "the delete marker in a file only our branch has passes" silent
rm -f "${repo:?}/src/gone.ts" "$repo/src/ours-only.ts"; printf 'export const b = 1\n' > "$repo/src/b.ts"

echo "group 2: lint caps"
awk 'BEGIN { for (i = 1; i <= 301; i++) printf "export const v%d = %d\n", i, i }' > "$repo/src/big.ts"
install_hook 1 "owned${TAB}src/big.ts\n"; set_tc green; run_hook
check "a .ts file over 300 lines blocks, naming the file, both numbers and the check" reason_has "src/big.ts: 301 lines, the cap is 300" lint-caps
check "pnpm tc was not run behind it" test "$(tc_calls)" = 0
awk 'BEGIN { for (i = 1; i <= 300; i++) printf "export const v%d = %d\n", i, i }' > "$repo/src/big.ts"; run_hook
check "at the cap it passes" silent
rm -f "${repo:?}/src/big.ts"

echo "group 3: typecheck"
install_hook 1 "content${TAB}src/a.ts\nowned${TAB}src/b.ts\n"; set_tc red-in; run_hook
check "tsc errors in a file the round may edit block, with the error text" reason_has "error TS2322" src/a.ts typecheck
set_tc huge; install_hook 1 "content${TAB}src/a.ts\n"; run_hook
check "a huge tsc log is cut: the whole reason stays under 5000 bytes" test "$(reason_bytes)" -lt 5000
set_tc red-out; install_hook 1 "content${TAB}src/a.ts\n"; run_hook
check "errors only in files the round may not edit do not block" silent
check "and the outcome says so" test "$(st .outcome)" = out-of-scope
set_tc red-none; install_hook 1 "content${TAB}src/a.ts\n"; run_hook
check "a tool failure with no TypeScript error line does not block" silent
set_tc red-in; install_hook 0 "content${TAB}src/a.ts\n"; run_hook
if silent && [ "$(tc_calls)" = 0 ]; then ok "without installed dependencies pnpm tc is not run and nothing blocks"; else bad "deps=0: rc=$h_rc out=[$h_out] calls $(tc_calls)"; fi

echo "bounds"
set_tc red-in; install_hook 1 "content${TAB}src/a.ts\n"
run_hook AGENT_STOP_MAX_BLOCKS=2; b1=0; blocked || b1=1
run_hook AGENT_STOP_MAX_BLOCKS=2; b2=0; blocked || b2=1
check "with a limit of 2 the first two attempts are blocked" test "$b1$b2" = 00
before="$(tc_calls)"
run_hook AGENT_STOP_MAX_BLOCKS=2
check "the third is allowed, silently" silent
check "the checks are not run once the limit is reached" test "$(tc_calls)" = "$before"
check "state: outcome block-cap with 2 blocks over 3 calls" test "$(st '[.outcome, .blocks, .calls] | join(" ")')" = "block-cap 2 3"
check "the round log says the limit was the reason" log_has 'allow (block-cap).*limit of 2 blocks'
install_hook 1 "content${TAB}src/a.ts\n"; set_tc red-in
run_hook AGENT_STOP_MAX_BLOCKS=banana
check "a limit that is not a number falls back to the default and blocks" blocked
install_hook 1 "content${TAB}src/a.ts\n"; set_tc red-in
printf '{"calls":4,"blocks":1,"spent_s":1200,"groups":[],"waived":[],"sigs":{}}\n' > "$state/state.json"; run_hook
if silent && [ "$(tc_calls)" = 0 ] && [ "$(st .outcome)" = time-budget ]; then ok "a used-up time budget allows the stop without running a check"; else bad "time budget: rc=$h_rc out=[$h_out] calls $(tc_calls) outcome $(st .outcome)"; fi
check "and the log line names the budget" log_has 'allow (time-budget).*budget of 1200s'
printf '{"calls":4,"blocks":1,"spent_s":8,"groups":[],"waived":[],"sigs":{}}\n' > "$state/state.json"; run_hook AGENT_STOP_BUDGET_SECONDS=12
if silent && [ "$(tc_calls)" = 0 ] && [ "$(st .outcome)" = time-budget ]; then ok "with under 10 seconds left pnpm tc is not started: time-budget"; else bad "budget tail: rc=$h_rc out=[$h_out] calls $(tc_calls) outcome $(st .outcome)"; fi
install_hook 1 "content${TAB}src/a.ts\n"; set_tc slow-red; run_hook
check "the time a run takes is added to the budget" test "$(st '.spent_s >= 2')" = true
if command -v timeout >/dev/null 2>&1; then
  install_hook 1 "content${TAB}src/a.ts\n"; set_tc slow
  t0="$(date +%s)"; run_hook AGENT_STOP_CHECK_TIMEOUT=2; t1="$(date +%s)"
  if silent && [ $((t1 - t0)) -lt 12 ]; then ok "a pnpm tc that does not finish is cut at its limit ($((t1 - t0))s) and the stop is allowed"; else bad "timeout: rc=$h_rc out=[$h_out] took $((t1 - t0))s"; fi
  check "state: check-timeout, and the log line says so" bash -c "[ \"\$(jq -r .outcome '$state/state.json')\" = check-timeout ] && grep -q 'allow (check-timeout)' '$state/stop-hook.log'"
else echo "skip a per-check timeout test: no timeout command"; fi

install_hook 1 "content${TAB}src/a.ts\n"; set_tc red-in
run_hook AGENT_STOP_MAX_BLOCKS=0
if silent && [ "$(tc_calls)" = 0 ] && [ "$(st .outcome)" = block-cap ]; then ok "a limit of 0 blocks switches the stop check off: allowed at once, no check run, outcome block-cap"; else bad "limit 0: rc=$h_rc out=[$h_out] calls $(tc_calls)"; fi

echo "another user's claude (the managed settings apply to every claude on the machine)"
printf 'export const a = 1\n<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> theirs\n' > "$repo/src/a.ts"
install_hook 1 "content${TAB}src/a.ts\n"; set_tc red-in
sed -i.bak 's/^RUN_AS=.*/RUN_AS=nobody-such-user-xyz/' "$tmp/tools/stop-hook/hook.conf"
run_hook
if silent && [ "$(tc_calls)" = 0 ] && [ ! -e "$state/state.json" ] && [ ! -e "$state/stop-hook.log" ]; then ok "run by any user but the sandbox user: silent allow, no check, no pnpm tc, nothing written (markers were there to find)"; else bad "other user: rc=$h_rc out=[$h_out] calls $(tc_calls) state $(ls "$state")"; fi
sed -i.bak "s/^RUN_AS=.*/RUN_AS=$(id -un)/" "$tmp/tools/stop-hook/hook.conf"
run_hook
check "run by the sandbox user itself (same files, same markers): it blocks" blocked
printf 'export const a = 1\n' > "$repo/src/a.ts"

echo "no progress"
awk 'BEGIN { for (i = 1; i <= 302; i++) printf "export const v%d = %d\n", i, i }' > "$repo/src/big.ts"
install_hook 1 "owned${TAB}src/big.ts\ncontent${TAB}src/a.ts\n"; set_tc red-same
run_hook; check "attempt 1: the cap is red, blocked" blocked
run_hook
check "attempt 2: the same failure again is waived and does not hide the next group: typecheck blocks" reason_has typecheck
check "state records the waiver" jq -e '.waived | index("lint-caps") != null' "$state/state.json"
set_tc green; run_hook
if silent && [ "$(st .outcome)" = no-progress ]; then ok "attempt 3: with typecheck fixed the stop is allowed, as no-progress (not green)"; else bad "no-progress end: rc=$h_rc out=[$h_out] outcome $(st .outcome)"; fi
rm -f "${repo:?}/src/big.ts"

echo "group 4: the report must account for the vanished-lines entries"
LONGA='src/main/claude-accounts/selection/claude-account-selection.ts'
LONGB='src/renderer/src/lib/agent-session/open/open-existing-structured-session.ts'
install_hook 1 "content${TAB}src/a.ts\n" "$LONGA\n$LONGB\n"; set_tc green
check "the installer stages the list the report must account for" bash -c "test -s '$tmp/tools/stop-hook/lost-files.txt' && test -f '$tmp/tools/stop-hook/lost-lines-claims.sh'"
run_hook_msg "All checks are green. Done."
check "a final message with no LOST-LINES line is refused" blocked
check "...and the reason names both files, the shape of the line and says why" reason_has "$LONGA" "$LONGB" 'LOST-LINES <file>: restored in' 'lost-lines'
check "state records the group" test "$(st '(.groups | join(","))')" = lost-lines
run_hook_msg "$(printf 'report\nLOST-LINES %s: already provided by x (renamed)\n' "$LONGA")"
check "one file accounted for, the other not: still refused, and only the missing one is named" bash -c "jq -e --arg a '$LONGA' --arg b '$LONGB' '.reason | contains(\$b) and (contains(\$a) | not)' '$tmp/h.out' >/dev/null"
run_hook_msg "$(printf 'LOST-LINES src/main/claude-acounts/selection/claude-acount-selection.ts: already provided by x\nLOST-LINES %s: left, because upstream dropped it\n' "$LONGB")"
check "a path that lost letters counts, and so does any verdict (the decision is the model's; review-needed judges it): allowed" silent
check "state: green" test "$(st .outcome)" = green
install_hook 1 "content${TAB}src/a.ts\n" "$LONGA\n"; set_tc green
run_hook_msg "$(printf '   LOST-LINES %s: restored in %s (x)\n' "$LONGA" "$LONGA")"
check "a line with leading blanks is read the way agent-round.sh reads it: allowed" silent
install_hook 1 "content${TAB}src/a.ts\n" "$LONGA\n"; set_tc green
run_hook_msg "- \`LOST-LINES $LONGA: restored in x\`"
check "a bullet or backticks in front hides the line from agent-round.sh, so it does not count here either: refused" blocked
install_hook 1 "content${TAB}src/a.ts\n" "$LONGA\n"; set_tc green
run_hook
check "the CLI's JSON has no last_assistant_message: nothing to judge, the stop is allowed" silent
install_hook 1 "content${TAB}src/a.ts\n" ""; set_tc green
run_hook_msg "no LOST-LINES at all"
check "a round with no entries is not asked for any" silent
install_hook 1 "content${TAB}src/a.ts\n" "$LONGA\n"; set_tc green
run_hook_msg "nothing"; run_hook_msg "nothing"
if silent && [ "$(st .outcome)" = no-progress ]; then ok "the same refusal twice in a row is waived (no progress), so a model that will not write the line cannot loop"; else bad "waiver: rc=$h_rc out=[$h_out] outcome $(st .outcome)"; fi
install_hook 1 "content${TAB}src/a.ts\n" "$LONGA\n"; set_tc red-in
run_hook_msg "nothing"
check "typecheck still comes first: a red typecheck blocks before the report is judged" reason_has typecheck

echo "group 5: a repair round's files.tsv holds the whole release (kind release), which must neither slow the check down nor widen what it reads"
reset_repo() { git -C "$repo" reset -q --hard && git -C "$repo" clean -q -f -d; }
# an upstream file with conflict markers in it, and one over its line cap, both committed: they are the release as it was, not the round's work
printf 'export const m = 1\n<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> theirs\n' > "$repo/src/legacy-markers.ts"
awk 'BEGIN { for (i = 1; i <= 320; i++) printf "export const w%d = %d\n", i, i }' > "$repo/src/legacy-big.ts"
git -C "$repo" add -A && git -C "$repo" commit -q -m "legacy upstream files"
{
  awk 'BEGIN { for (i = 1; i <= 30000; i++) printf "release\tfake/dir%d/file%d.ts\n", i % 300, i }'
  printf 'release\tsrc/a.ts\nrelease\tsrc/b.ts\nrelease\tsrc/legacy-markers.ts\nrelease\tsrc/legacy-big.ts\ncontent\tsrc/conflicted.ts\n'
} > "$tmp/big-files.tsv"
check "fixture: the list has 30000 release lines" test "$(grep -c '^release' "$tmp/big-files.tsv")" -gt 30000
install_hook 1 "@$tmp/big-files.tsv"; set_tc green
t0="$(date +%s)"; run_hook; t1="$(date +%s)"
if silent && [ $((t1 - t0)) -lt 15 ]; then ok "an untouched release is silent, even with a file full of markers and one over its cap in it, and a 30000-line list is read in $((t1 - t0))s"; else bad "release list: rc=$h_rc out=[$h_out] took $((t1 - t0))s"; fi
printf 'info the 30000-line files.tsv: the hook took %ss\n' "$((t1 - t0))"
printf 'one more line\n' >> "$repo/src/legacy-markers.ts"; run_hook
check "the same file blocks once the round has changed it" blocked
check "...and the reason names it" reason_has src/legacy-markers.ts conflict-markers
reset_repo
printf 'export const extra = 1\n' >> "$repo/src/legacy-big.ts"; run_hook
check "an upstream file over its cap blocks once the round has changed it" reason_has src/legacy-big.ts "the cap is 300" lint-caps
check "...and the reason tells it to put the new logic in a new file under src/" reason_has "NEW file under src/" "never helpers, utils or common"
reset_repo
install_hook 1 "content${TAB}src/a.ts\n"; printf 'export const extra = 1\n' >> "$repo/src/legacy-big.ts"; awk 'BEGIN { for (i = 1; i <= 320; i++) printf "export const w%d = %d\n", i, i }' >> "$repo/src/legacy-big.ts"; run_hook
check "without a release kind (a resolve round) a changed file outside the list is not looked at, and the reason of a cap never mentions a new file" silent
reset_repo

install_hook 1 "@$tmp/big-files.tsv"; set_tc green
printf 'export const n = 1\n<<<<<<< HEAD\nx\n>>>>>>> t\n' > "$repo/src/added-by-round.ts"; run_hook
check "a new file the round added under src/ is checked: markers in it block" reason_has src/added-by-round.ts conflict-markers
reset_repo
mkdir -p "$repo/docs"; printf '<<<<<<< HEAD\nx\n>>>>>>> t\n' > "$repo/docs/n.md"; printf 'declare module "x"\n<<<<<<< HEAD\n>>>>>>> t\n' > "$repo/src/types.d.ts"; printf '<<<<<<< HEAD\n>>>>>>> t\n' > "$repo/src/n.test.ts"; run_hook
check "a new file outside src/, a type declaration and a test are not on the list (finish removes them), so they are not read" silent
reset_repo
awk 'BEGIN { for (i = 1; i <= 301; i++) printf "export const z%d = %d\n", i, i }' > "$repo/src/added-big.ts"; run_hook
check "a new file over its cap blocks" reason_has src/added-big.ts "the cap is 300"
reset_repo
printf 'DELETE-THIS-FILE\n' > "$repo/src/b.ts"; run_hook
check "the delete marker in a release file blocks (an upstream file is never deleted: finish would revert it)" reason_has src/b.ts DELETE-THIS-FILE
reset_repo

set_tc red-b; install_hook 1 "@$tmp/big-files.tsv"; run_hook
check "a typecheck error in an upstream file that no customization owns and the round did not touch is the round's to fix: it blocks" reason_has src/b.ts typecheck "error TS2322"
install_hook 1 "content${TAB}src/a.ts\n"; run_hook
check "...while in a resolve round (no release kind) the same error is out of scope and does not block" silent
set_tc red-out; install_hook 1 "@$tmp/big-files.tsv"; run_hook
check "an error in a file that is not on the list at all (a test, config, a file that is not upstream's) still does not block" silent
set_tc red-new; install_hook 1 "@$tmp/big-files.tsv"; printf 'export const n = 1\n' > "$repo/src/newfile.ts"; run_hook
check "an error in a new file the round added under src/ blocks" reason_has src/newfile.ts typecheck
reset_repo
set_tc green
install_hook 1 "@$tmp/big-files.tsv"; mv "$repo/.git" "$tmp/dot-git-away"; printf '<<<<<<< HEAD\n>>>>>>> t\n' >> "$repo/src/a.ts"; run_hook
check "when git cannot say what changed, the release files are not checked (no block, no hook error)" silent
mv "$tmp/dot-git-away" "$repo/.git"; reset_repo

echo "fail open"
install_hook 1 "content${TAB}src/a.ts\n"; set_tc red-in
rm -f "${tmp:?}/tools/stop-hook/files.tsv"; run_hook
if silent && [ "$(st .outcome)" = hook-error ]; then ok "a missing input file: exit 0, no output, outcome hook-error"; else bad "missing input: rc=$h_rc out=[$h_out] outcome $(st .outcome)"; fi
install_hook 1 "content${TAB}src/a.ts\n"; printf 'not json {' > "$state/state.json"; run_hook
if silent && [ "$(st .outcome)" = hook-error ]; then ok "a corrupt state file: exit 0, no output, outcome hook-error"; else bad "corrupt state: rc=$h_rc out=[$h_out]"; fi
install_hook 1 "content${TAB}src/a.ts\n"; rm -f "${tmp:?}/tools/stop-hook/lib.sh"; run_hook
check "a missing helper script: exit 0, no output" silent
install_hook 1 "content${TAB}src/a.ts\n"; rm -f "${tmp:?}/tools/stop-hook/hook.conf"; run_hook
check "a missing hook.conf: exit 0, no output" silent
install_hook 1 "content${TAB}src/a.ts\n"; rm -rf "${state:?}"; run_hook
check "a missing state directory: exit 0, no output" silent
install_hook 1 "content${TAB}src/a.ts\n"; mkdir -p "$tmp/badjq"
printf '#!/usr/bin/env bash\nexit 2\n' > "$tmp/badjq/jq"; chmod +x "$tmp/badjq/jq"
h_rc=0; h_out="$(cd / && printf '{"cwd":"/"}' | env PATH="$tmp/badjq:$stubs:$PATH" bash "$hook" 2>/dev/null)" || h_rc=$?
check "a tool that fails with exit 2 (which would BLOCK if it leaked out) still ends in exit 0 with no output" silent
install_hook 1 "content${TAB}src/a.ts\n"; set_tc red-in
h_rc=0; h_out="$(env PATH="$stubs:$PATH" bash "$hook" < /dev/null 2>/dev/null)" || h_rc=$?
check "empty stdin (no JSON at all): exit 0" test "$h_rc" = 0

echo "group 5: e2e (the specs that were red in the previous macOS check, run through agent-e2e)"
SPECS="tests/e2e/a.spec.ts\ntests/e2e/sub/b.spec.ts\n"
e2e_calls() { wc -l < "$e2e/calls" | tr -d ' '; }
set_e2e() { printf '%s' "$1" > "$e2e/mode"; : > "$e2e/calls"; rm -f "$e2e/sleep"; }
E2E_STUB=1 install_hook 1 "content${TAB}src/a.ts\n" "" "$SPECS"; set_tc green; set_e2e green
check "the installer wires the wrapper and the list into the hook: hook.conf names the wrapper, e2e-specs.txt is the list" bash -c "grep -qx 'E2E_WRAPPER=$tmp/tools/bin/agent-e2e' '$tmp/tools/stop-hook/hook.conf' && test \"\$(cat '$tmp/tools/stop-hook/e2e-specs.txt')\" = \"\$(printf 'tests/e2e/a.spec.ts\ntests/e2e/sub/b.spec.ts')\""
check "the hook's own timeout covers the cheap checks plus one wrapper run" jq -e '.hooks.Stop[0].hooks[0].timeout >= 2400' "$tmp/etc/managed-settings.json"
run_hook
if silent && [ "$(e2e_calls)" = 1 ]; then ok "all cheap checks green and the specs green: silent, the wrapper ran once"; else bad "e2e green: rc=$h_rc out=[$h_out] calls $(e2e_calls)"; fi
check "it ran exactly the listed specs, with the per-run limit of 900 s" test "$(cat "$e2e/calls")" = "AGENT_E2E_TIMEOUT=900 tests/e2e/a.spec.ts tests/e2e/sub/b.spec.ts"
check "state: one e2e run is recorded, with its time" test "$(st '[(.e2e_runs), (.e2e_spent_s >= 0), .outcome] | map(tostring) | join(" ")')" = "1 true green"
set_e2e red; set_tc green
run_hook
check "red specs block the stop with the digest and the guidance" blocked
check "the reason names the group, the failing test, and tells the model to search the whole spec" reason_has "e2e is red" "AGENT-E2E: RED. 1 failed" "tests/e2e/a.spec.ts:11:5 sidebar title" "search the WHOLE spec file" "Linux layout"
check "and is bounded" test "$(reason_bytes)" -lt 5200
check "state: the group is recorded, one block" test "$(st '[.outcome, .blocks, (.groups | join(","))] | join(" ")')" = "block 1 e2e"
run_hook
if silent && [ "$(st .outcome)" = no-progress ] && [ "$(e2e_calls)" = 2 ]; then ok "the same red specs again (only the timing and the log path differ): waived, the stop is allowed with no-progress"; else bad "e2e waiver: rc=$h_rc out=[$h_out] outcome $(st .outcome) calls $(e2e_calls)"; fi
check "the waiver is recorded" test "$(st '.waived | join(",")')" = e2e
E2E_STUB=1 install_hook 1 "content${TAB}src/a.ts\n" "" "$SPECS"; set_tc green; set_e2e red
run_hook; set_e2e red2; run_hook
check "the same test failing at ANOTHER assertion (another source line, the same title and first error line) is progress, not a repeat: it blocks again (block 2), it is not waived" bash -c "test \"\$(jq -r '.decision' '$tmp/h.out')\" = block && test \"\$(jq -r '.blocks' '$state/state.json')\" = 2"
E2E_STUB=1 install_hook 1 "content${TAB}src/a.ts\n" "" "$SPECS"; set_tc green; set_e2e red
run_hook; run_hook
check "the digest differs on every run (a total with its duration, a retry count, the line of the test) and the failure is still the same: waived from the failures list" test "$(st .outcome)" = no-progress
E2E_STUB=1 install_hook 1 "content${TAB}src/a.ts\n" "" "$SPECS"; set_tc green; set_e2e red-nofile
run_hook; run_hook
check "without a failures list the digest is signed with its durations removed: the same failure is still waived" test "$(st .outcome)" = no-progress
echo "  (the cheap checks come first, and the budgets are kept apart)"
printf 'export const a = 1\n<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> t\n' > "$repo/src/a.ts"
E2E_STUB=1 install_hook 1 "content${TAB}src/a.ts\n" "" "$SPECS"; set_tc green; set_e2e red
run_hook
check "a red cheap group blocks first: the reason is the conflict markers' and the wrapper is not run" bash -c "jq -e '.reason | contains(\"conflict-markers is red\")' '$tmp/h.out' && test '$(e2e_calls)' = 0"
printf 'export const a = 1\n' > "$repo/src/a.ts"
E2E_STUB=1 install_hook 1 "content${TAB}src/a.ts\n" "" "$SPECS"; set_tc green; set_e2e green; printf '2' > "$e2e/sleep"
run_hook
check "the minutes of the wrapper are charged to the e2e budget and not to the budget of the cheap checks" test "$(st '[(.e2e_spent_s >= 2), (.spent_s < 2)] | map(tostring) | join(" ")')" = "true true"
E2E_STUB=1 install_hook 1 "content${TAB}src/a.ts\n" "" "$SPECS"; set_tc green; set_e2e green
printf '{"calls":1,"blocks":0,"spent_s":0,"e2e_spent_s":1500,"groups":[],"waived":[],"sigs":{}}\n' > "$state/state.json"
run_hook
check "with 300 s of the e2e budget left the wrapper gets 300, not 900" test "$(cat "$e2e/calls")" = "AGENT_E2E_TIMEOUT=300 tests/e2e/a.spec.ts tests/e2e/sub/b.spec.ts"
set_e2e green
printf '{"calls":1,"blocks":0,"spent_s":0,"e2e_spent_s":1600,"groups":[],"waived":[],"sigs":{}}\n' > "$state/state.json"
run_hook
if silent && [ "$(e2e_calls)" = 0 ] && [ "$(st .outcome)" = time-budget ]; then ok "under 300 s of the e2e budget left: not run, the stop is allowed (time-budget)"; else bad "e2e budget: rc=$h_rc out=[$h_out] calls $(e2e_calls) outcome $(st .outcome)"; fi
check "and the log says which budget" log_has 'allow (time-budget).*e2e 1800s'
echo "  (what the wrapper's other answers mean)"
for pair in "notrun:blocked" "timedout:silent" "refuse:silent"; do
  mode="${pair%%:*}"; want="${pair##*:}"
  E2E_STUB=1 install_hook 1 "content${TAB}src/a.ts\n" "" "$SPECS"; set_tc green; set_e2e "$mode"; run_hook
  if "$want"; then ok "wrapper says $mode: $want"; else bad "wrapper $mode: rc=$h_rc out=[$h_out]"; fi
  if [ "$mode" = notrun ]; then check "a build that does not run (NOT RUN) is shown to the model with its error" reason_has "NOT RUN" "error TS2322"; fi
  if [ "$mode" = timedout ]; then check "a run that hit its time limit allows the stop as check-timeout" test "$(st .outcome)" = check-timeout; fi
done
E2E_STUB=1 install_hook 1 "content${TAB}src/a.ts\n" "" "$SPECS"; set_tc green; set_e2e red; run_hook AGENT_STOP_MAX_BLOCKS=1; set_e2e red2; run_hook AGENT_STOP_MAX_BLOCKS=1
if silent && [ "$(st .outcome)" = block-cap ] && [ "$(e2e_calls)" = 0 ]; then ok "the block limit is shared: after one e2e block the next stop is block-cap and the wrapper is not run"; else bad "shared cap: rc=$h_rc out=[$h_out] outcome $(st .outcome) calls $(e2e_calls)"; fi
echo "  (the stall watchdog's heartbeat)"
E2E_STUB=1 install_hook 1 "content${TAB}src/a.ts\n" "" "$SPECS"; set_tc slow-red; set_e2e green; rm -f "$state/heartbeat"
run_hook AGENT_HEARTBEAT_EVERY=1
check "the hook writes to the state dir's heartbeat file while its checks run (a two second check, one beat a second)" bash -c "test \$(wc -l < '$state/heartbeat' | tr -d ' ') -ge 2"
n_hb="$(wc -l < "$state/heartbeat" | tr -d ' ')"; sleep 2.5
check "and the beat stops when the hook has ended" test "$(wc -l < "$state/heartbeat" | tr -d ' ')" = "$n_hb"
echo "  (nothing to run, nothing blocked)"
E2E_STUB=1 install_hook 1 "content${TAB}src/a.ts\n" "" ""; set_tc green; set_e2e red; run_hook
if silent && [ "$(e2e_calls)" = 0 ]; then ok "no list of red specs: the group is skipped, the wrapper is not run"; else bad "no list: rc=$h_rc out=[$h_out] calls $(e2e_calls)"; fi
check "and the installer wires no wrapper without a list" bash -c "! grep -q E2E_WRAPPER '$tmp/tools/stop-hook/hook.conf'"
install_hook 1 "content${TAB}src/a.ts\n" "" "$SPECS"; set_tc green; set_e2e red; run_hook
if silent && [ "$(e2e_calls)" = 0 ]; then ok "no wrapper installed (no Xvfb at setup, no dependencies): the group is skipped"; else bad "no wrapper: rc=$h_rc out=[$h_out] calls $(e2e_calls)"; fi
check "and hook.conf names none" bash -c "! grep -q E2E_WRAPPER '$tmp/tools/stop-hook/hook.conf'"
install_hook 1 "content${TAB}src/a.ts\n" "" "tests/e2e/ok.spec.ts\n../tests/e2e/x.spec.ts\nsrc/a.ts\ntests/e2e/../../etc/p.spec.ts\ntests/e2e/has space.spec.ts\ntests/e2e/b.spec.ts\n"
check "the installer keeps only plain tests/e2e spec paths from the list (it is data from an artifact)" test "$(tr '\n' ' ' < "$tmp/tools/stop-hook/e2e-specs.txt")" = "tests/e2e/ok.spec.ts tests/e2e/b.spec.ts "
install_hook 1 "content${TAB}src/a.ts\n" "" "$(for i in $(seq 1 12); do printf 'tests/e2e/s%s.spec.ts\\n' "$i"; done)"
check "at most 8 specs" test "$(wc -l < "$tmp/tools/stop-hook/e2e-specs.txt" | tr -d ' ')" = 8
if ! PATH="/usr/bin:/bin" command -v xvfb-run >/dev/null 2>&1; then
  E2E_STUB=1 install_hook 1 "content${TAB}src/a.ts\n" "" "$SPECS"; set_tc green; set_e2e red
  rm -f "$stubs/xvfb-run"; run_hook; printf '#!/bin/sh\nexec "$@"\n' > "$stubs/xvfb-run"; chmod +x "$stubs/xvfb-run"
  if silent && [ "$(e2e_calls)" = 0 ]; then ok "no Xvfb in the sandbox: the group is skipped"; else bad "no xvfb: rc=$h_rc out=[$h_out] calls $(e2e_calls)"; fi
else echo "skip: the no-Xvfb case, this machine has xvfb-run in /usr/bin"; fi

echo "lint: oxlint on the changed files the round may edit"
set_mode() { printf '%s' "$2" > "$tc/$1-mode"; : > "$tc/$1-calls"; }
mode_calls() { wc -l < "$tc/$1-calls" | tr -d ' '; }
printf 'export const a = 2\n' > "$repo/src/a.ts"
install_hook 1 "content${TAB}src/a.ts\nowned${TAB}src/b.ts\n"; set_tc green; set_mode lint red
run_hook
check "a lint error blocks before the typecheck, and the reason shows it" bash -c "jq -e '.reason | contains(\"lint is red\") and contains(\"no-debugger\")' '$tmp/h.out' && test '$(tc_calls)' = 0"
check "only the changed file is linted, not the untouched one the round may edit" test "$(cat "$tc/lint-calls")" = src/a.ts
run_hook
if silent && [ "$(st .outcome)" = no-progress ]; then ok "the same lint errors again (only the timing differs): waived"; else bad "lint waiver: rc=$h_rc out=[$h_out] outcome $(st .outcome)"; fi
install_hook 1 "content${TAB}src/a.ts\n"; set_tc green; set_mode lint crash; run_hook
if silent && [ "$(tc_calls)" = 1 ]; then ok "oxlint that fails without a diagnostic does not block"; else bad "lint crash: rc=$h_rc out=[$h_out]"; fi
printf 'export const a = 1\n' > "$repo/src/a.ts"
install_hook 1 "content${TAB}src/a.ts\n"; set_tc green; set_mode lint red; run_hook
if silent && [ "$(mode_calls lint)" = 0 ]; then ok "nothing changed: oxlint is not run"; else bad "lint unchanged: rc=$h_rc out=[$h_out] calls $(mode_calls lint)"; fi
set_mode lint green

echo "unit: the test files that were red in the previous unit check"
UNITS="src/a.test.ts\nsrc/gone.test.ts\n"
printf 'test("a", () => {})\n' > "$repo/src/a.test.ts"
install_hook 1 "content${TAB}src/a.ts\n" "" "" "$UNITS"; set_tc green; set_mode unit green; run_hook
if silent && [ "$(cat "$tc/unit-calls")" = "exec vitest run --config config/vitest.config.ts --maxWorkers=2 src/a.test.ts" ]; then ok "the existing listed test files are run, once, through the sandbox's vitest"; else bad "unit green: rc=$h_rc out=[$h_out] calls [$(cat "$tc/unit-calls")]"; fi
install_hook 1 "content${TAB}src/a.ts\n" "" "" "$UNITS"; set_tc green; set_mode unit red; run_hook
check "a still red test file blocks, named, with the rule for changing tests" reason_has "unit is red" "src/a.test.ts" "never remove an assertion or skip it"
run_hook
if silent && [ "$(st .outcome)" = no-progress ]; then ok "the same failed tests again (other durations): waived"; else bad "unit waiver: rc=$h_rc out=[$h_out] outcome $(st .outcome)"; fi
install_hook 1 "content${TAB}src/a.ts\n" "" "" "$UNITS"; set_tc green; set_mode unit crash; run_hook
if silent; then ok "a vitest that fails without a failed test does not block"; else bad "unit crash: out=[$h_out]"; fi
install_hook 1 "content${TAB}src/a.ts\n" "" "" "$UNITS"; set_tc green; set_mode unit slow; run_hook AGENT_STOP_UNIT_TIMEOUT=1
if silent && [ "$(st .outcome)" = green ]; then ok "a run over its time limit is skipped, not a block"; else bad "unit slow: rc=$h_rc out=[$h_out] outcome $(st .outcome)"; fi
install_hook 1 "content${TAB}src/a.ts\n" "" "" "$UNITS"; set_tc green; set_mode unit red
printf '{"calls":1,"blocks":0,"spent_s":0,"unit_spent_s":880,"groups":[],"waived":[],"sigs":{}}\n' > "$state/state.json"
run_hook
if silent && [ "$(mode_calls unit)" = 0 ]; then ok "the unit budget is used up: not run"; else bad "unit budget: out=[$h_out] calls $(mode_calls unit)"; fi
install_hook 1 "content${TAB}src/a.ts\n" "" "" "src/ok.test.ts\n../x.test.ts\n/etc/x.test.ts\n-x.test.ts\nsrc/a.ts\nsrc/has space.test.ts\n"
check "the installer keeps only plain test paths from the list (it is data from an artifact)" test "$(tr '\n' ' ' < "$tmp/tools/stop-hook/unit-tests.txt")" = "src/ok.test.ts "
rm -f "$repo/src/a.test.ts"; set_mode unit green

echo
if [ "$fails" -eq 0 ]; then echo "all checks passed"; else echo "$fails check(s) FAILED"; exit 1; fi
