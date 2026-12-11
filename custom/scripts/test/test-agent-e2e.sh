#!/usr/bin/env bash
# Test for agent-e2e.sh (the Playwright wrapper the sync agent runs inside its sandbox) with stub pnpm, npx and xvfb-run: no Electron, no display,
# no network, no model, no key. It checks the refusals (arguments, user, Xvfb, missing conf), the gate's commands and environment, the digest for
# green, red (the real Playwright list log of the gate fixtures), a build that fails and a CLI typecheck that fails (no spec ran), a global-setup
# error, the time budget (the whole process tree is gone afterwards), a TERM from the Bash tool, the run lock and the heartbeat.
# Run: bash custom/scripts/test/test-agent-e2e.sh   (needs bash, git, jq, perl; about 40 s)
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
scripts="$(cd "$here/.." && pwd)"
fixtures="$here/fixtures/gate-logs"
for tool in jq perl pgrep; do command -v "$tool" >/dev/null 2>&1 || { echo "missing tool: $tool"; exit 2; }; done
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
fails=0
ok() { printf 'ok   %s\n' "$1"; }
bad() { printf 'FAIL %s\n' "$1"; fails=$((fails + 1)); }
check() { local name="$1"; shift; if "$@" >/dev/null 2>&1; then ok "$name"; else bad "$name"; fi; }

# The installed layout: a root-owned-style tools dir with the script, its two libraries and the conf; the sandbox copy; the state dir.
inst="$tmp/inst/e2e"; repo="$tmp/sandbox/repo"; state="$tmp/state"; bin="$tmp/bin"
mkdir -p "$inst" "$repo/tests/e2e/sub" "$repo/tests/e2e/helpers" "$state" "$bin"
cp "$scripts/agent-e2e.sh" "$scripts/lib.sh" "$scripts/gate-details.sh" "$inst/"
repo="$(cd "$repo" && pwd -P)"
printf 'RUN_AS=%s\nREPO=%s\nSTATE_DIR=%s\n' "$(id -un)" "$repo" "$state" > "$inst/agent-e2e.conf"
printf 'test\n' > "$repo/tests/e2e/a.spec.ts"; printf 'test\n' > "$repo/tests/e2e/sub/b.spec.ts"; printf 'x\n' > "$repo/tests/e2e/helpers/h.ts"
ln -s a.spec.ts "$repo/tests/e2e/link.spec.ts"
mkdir -p "$tmp/outside" && printf 'test\n' > "$tmp/outside/c.spec.ts" && ln -s "$tmp/outside" "$repo/tests/e2e/linkdir"
for n in 1 2 3 4 5 6 7 8 9 10 11 12 13; do printf 'test\n' > "$repo/tests/e2e/many$n.spec.ts"; done

# The stubs. SCENARIO picks what they do; CALLS records every call with the variables that matter.
cat > "$bin/pnpm" <<'S'
#!/usr/bin/env bash
echo "pnpm $*" >> "$CALLS"
case "$*" in
  "run ensure:electron-runtime") [ "${SCENARIO:-}" != runtime-fail ] || { echo "node-gyp failed"; exit 1; } ;;
  "run build:cli") if [ "${SCENARIO:-}" = cli-fail ]; then printf 'src/cli/index.ts(3,5): error TS2322: Type string is not assignable to type number.\n'; exit 2; fi ;;
esac
exit 0
S
cat > "$bin/npx" <<'S'
#!/usr/bin/env bash
echo "npx $*" >> "$CALLS"
case "$1" in
  electron-vite)
    echo "env: VITE_EXPOSE_STORE=${VITE_EXPOSE_STORE:-} ORCA=$(env | grep -c '^ORCA_' || true)" >> "$CALLS"
    if [ "${SCENARIO:-}" = build-fail ]; then cat "$FIXTURES/e2e-build-failure.txt"; exit 1; fi
    exit 0 ;;
  playwright)
    echo "env: ORCA_BACKGROUND_LAUNCH=${ORCA_BACKGROUND_LAUNCH:-} SKIP_BUILD=${SKIP_BUILD:-} CI=${CI:-} ORCA_leftover=$(env | grep '^ORCA_' | grep -v '^ORCA_BACKGROUND_LAUNCH=' | wc -l | tr -d ' ')" >> "$CALLS"
    case "${SCENARIO:-}" in
      green) printf 'Running 2 tests using 1 worker\n\n  ok 1 [electron-headless] > a.spec.ts:3:5 > one (1.2s)\n  ok 2 [electron-headless] > a.spec.ts:9:5 > two (2.0s)\n\n  2 passed (4.1s)\n'; exit 0 ;;
      red) printf 'Running 31 tests using 1 worker\n\n'
        d1=test-results/worktree-jump-palette-new--4f4ae-ed-row-Create-group-Folders-electron-headless
        d2=test-results/worktree-jump-palette-proj-c5009-a-name-typed-in-the-palette-electron-headless
        mkdir -p "$d1" "$d2"; : > "$d1/error-context.md"; : > "$d1/test-failed-1.png"; : > "$d2/error-context.md"
        cat "$FIXTURES/playwright-list-real-e2e.txt"; exit 1 ;;
      global-setup) printf '[e2e] Building bundled CLI...\nError: global setup failed: ENOSPC\n'; exit 1 ;;
      slow|hang)
        sleep 120 & echo "$!" > "$STUB_DIR/grandchild.pid"
        echo "$$" > "$STUB_DIR/npx.pid"
        wait ;;
      short) sleep 3; printf 'Running 1 test using 1 worker\n\n  1 passed (3.0s)\n'; exit 0 ;;
    esac
    exit 0 ;;
esac
S
cat > "$bin/xvfb-run" <<'S'
#!/usr/bin/env bash
echo "xvfb-run $*" >> "$CALLS"
[ "$1" != --auto-servernum ] || shift
case "${1-}" in --server-args=*) echo "xvfb-screen ${1#--server-args=}" >> "$CALLS"; shift ;; esac
exec "$@"
S
chmod +x "$bin/pnpm" "$bin/npx" "$bin/xvfb-run"
export CALLS="$tmp/calls" FIXTURES="$fixtures" STUB_DIR="$tmp"
export PATH="$bin:$PATH"

run() { # SCENARIO ARGS...: run the installed wrapper, print its stdout to $tmp/out and its stderr to $tmp/err, leave the exit code in $rc
  local sc="$1"; shift
  : > "$CALLS"; rm -rf "$repo/test-results"
  rc=0
  SCENARIO="$sc" bash "$inst/agent-e2e.sh" "$@" > "$tmp/out" 2> "$tmp/err" || rc=$?
}

echo "refusals (exit 2, nothing is run)"
run green; check "no argument: exit 2 with the usage" bash -c "test $rc = 2 && grep -q 'usage: agent-e2e' '$tmp/err'"
run green src/a.ts; check "a path outside tests/e2e is refused" bash -c "test $rc = 2 && grep -q 'not a Playwright spec' '$tmp/err'"
run green tests/e2e/helpers/h.ts; check "a file that is not a .spec.ts is refused" test "$rc" = 2
run green /etc/passwd.spec.ts; check "an absolute path is refused" test "$rc" = 2
run green 'tests/e2e/../../etc/x.spec.ts'; check "a path with .. is refused" test "$rc" = 2
run green 'tests/e2e/a b.spec.ts'; check "a path with a space is refused" test "$rc" = 2
run green tests/e2e/nope.spec.ts; check "a spec that does not exist is refused" bash -c "test $rc = 2 && grep -q 'no such spec' '$tmp/err'"
run green tests/e2e/link.spec.ts; check "a symlink as spec is refused" test "$rc" = 2
run green tests/e2e/linkdir/c.spec.ts; check "a spec reached through a symlinked directory is refused" test "$rc" = 2
run green tests/e2e/many1.spec.ts tests/e2e/many2.spec.ts tests/e2e/many3.spec.ts tests/e2e/many4.spec.ts tests/e2e/many5.spec.ts tests/e2e/many6.spec.ts tests/e2e/many7.spec.ts tests/e2e/many8.spec.ts tests/e2e/many9.spec.ts tests/e2e/many10.spec.ts tests/e2e/many11.spec.ts tests/e2e/many12.spec.ts tests/e2e/many13.spec.ts
check "more than 12 spec files are refused" bash -c "test $rc = 2 && grep -q 'at most 12' '$tmp/err'"
check "none of the refusals ran a tool" test ! -s "$CALLS"
sed "s/^RUN_AS=.*/RUN_AS=somebody-else-entirely/" "$inst/agent-e2e.conf" > "$tmp/conf.other" && cp "$inst/agent-e2e.conf" "$tmp/conf.good" && cp "$tmp/conf.other" "$inst/agent-e2e.conf"
run green tests/e2e/a.spec.ts; check "another user than the sandbox user is refused" bash -c "test $rc = 2 && grep -q 'only as the sandbox user' '$tmp/err'"
rm "$inst/agent-e2e.conf"
run green tests/e2e/a.spec.ts; check "without the conf nothing runs (there is no environment bypass)" bash -c "test $rc = 2 && grep -q 'not installed here' '$tmp/err'"
cp "$tmp/conf.good" "$inst/agent-e2e.conf"
nox="$tmp/bin-noxvfb"; mkdir -p "$nox"; cp "$bin/pnpm" "$bin/npx" "$nox/"
if ! PATH="/usr/bin:/bin" command -v xvfb-run >/dev/null 2>&1; then
  rc=0; PATH="$nox:/usr/bin:/bin" SCENARIO=green bash "$inst/agent-e2e.sh" tests/e2e/a.spec.ts > "$tmp/out" 2> "$tmp/err" || rc=$?
  check "no xvfb-run: exit 2 with the reason" bash -c "test $rc = 2 && grep -q 'xvfb-run is not installed' '$tmp/err'"
else ok "no xvfb-run: skipped (this machine has xvfb-run in /usr/bin)"; fi

echo "a green run"
export ORCA_SOMETHING=leak ORCA_E2E_WEB_CLIENT=1 ORCA_BACKGROUND_LAUNCH=0
run green tests/e2e/a.spec.ts tests/e2e/sub/b.spec.ts tests/e2e/a.spec.ts
check "exit 0" test "$rc" = 0
check "the digest says GREEN with the count and each spec once" bash -c "head -n 1 '$tmp/out' | grep -q '^AGENT-E2E: GREEN. 2 passed: tests/e2e/a.spec.ts tests/e2e/sub/b.spec.ts\$'"
check "the stages run in the gate's order" bash -c "grep -n -E '^(pnpm|npx|xvfb-run)' '$CALLS' | sed 's/^[0-9]*://' | cut -c1-60 | tr '\n' '|' | grep -q '^pnpm run ensure:electron-runtime|npx electron-vite build --mode e2e|pnpm run build:cli|xvfb-run --auto-servernum --server-args=-screen 0 19'"
check "Playwright gets the gate's flags" grep -q -- 'npx playwright test tests/e2e/a.spec.ts tests/e2e/sub/b.spec.ts --config tests/playwright.config.ts --project=electron-headless --workers=1 --trace=off --reporter=list$' "$CALLS"
check "the virtual display is the macOS gate's window size by default" grep -q '^xvfb-screen -screen 0 1920x970x24$' "$CALLS"
check "the build is the e2e build with the store exposed" grep -q '^env: VITE_EXPOSE_STORE=true' "$CALLS"
check "every ORCA_ variable is gone but ORCA_BACKGROUND_LAUNCH=1" grep -q '^env: ORCA_BACKGROUND_LAUNCH=1 SKIP_BUILD=1 CI=true ORCA_leftover=0$' "$CALLS"
check "the build step sees no ORCA_ variable at all" grep -q 'VITE_EXPOSE_STORE=true ORCA=1$' "$CALLS"
check "the last line names the full log, as a # comment" bash -c "tail -n 1 '$tmp/out' | grep -q '^# elapsed [0-9]*s; full log: $state/e2e/run-[0-9]*/full.log\$'"
check "the full log holds every stage" bash -c "grep -c '^=== stage ' '$state/e2e/run-1/full.log' | grep -q '^8\$'"
check "the run lock is released" test ! -e "$state/e2e/lock"
unset ORCA_SOMETHING ORCA_E2E_WEB_CLIENT ORCA_BACKGROUND_LAUNCH

echo "the virtual display size (AGENT_E2E_SCREEN)"
AGENT_E2E_SCREEN=1440x900x24 run green tests/e2e/a.spec.ts
check "a valid override is used" grep -q '^xvfb-screen -screen 0 1440x900x24$' "$CALLS"
AGENT_E2E_SCREEN='1920x970x24 -ac' run green tests/e2e/a.spec.ts
check "an override that smuggles another server argument is ignored" grep -q '^xvfb-screen -screen 0 1920x970x24$' "$CALLS"
AGENT_E2E_SCREEN='10x10x24' run green tests/e2e/a.spec.ts
check "an absurd size falls back to the macOS gate's" grep -q '^xvfb-screen -screen 0 1920x970x24$' "$CALLS"
AGENT_E2E_SCREEN='1920x970x8' run green tests/e2e/a.spec.ts
check "a colour depth other than 24 falls back too" grep -q '^xvfb-screen -screen 0 1920x970x24$' "$CALLS"

echo "a red run (a real Playwright list log of the e2e gate: run 47835542632, round 2 of the v1.4.295 sync)"
run red tests/e2e/a.spec.ts
check "exit 1" test "$rc" = 1
check "RED with the counts" bash -c "head -n 1 '$tmp/out' | grep -q '^AGENT-E2E: RED. 2 failed, 29 passed: tests/e2e/a.spec.ts\$'"
check "every failing test is named with spec, line and title" bash -c "grep -q 'worktree-jump-palette-new-worktree-discovery.spec.ts:89:5' '$tmp/out' && grep -q 'worktree-jump-palette-project-create.spec.ts:112:5' '$tmp/out' && grep -q 'the key hint' '$tmp/out'"
check "the failing source line and the location are shown" bash -c "grep -q \"> 176 |.*toHaveAttribute('aria-selected', 'true')\" '$tmp/out' && grep -q 'discovery.spec.ts:176:31' '$tmp/out'"
check "the assertion text is shown" bash -c "grep -q 'Expected: \"true\"' '$tmp/out' && grep -q 'Received: \"false\"' '$tmp/out'"
check "the paths of the evidence are absolute and exist (the error context of each failure; no screenshot is offered)" bash -c "grep -q '^$repo/test-results/worktree-jump-palette-new--4f4ae-ed-row-Create-group-Folders-electron-headless/error-context.md\$' '$tmp/out' && ! grep -q 'png' '$tmp/out' && grep -q '^$repo/test-results/worktree-jump-palette-proj-c5009-a-name-typed-in-the-palette-electron-headless/error-context.md\$' '$tmp/out'"
check "it says that the first red assertion hides the later steps and that Linux is a proxy" bash -c "grep -q 'FIRST red assertion' '$tmp/out' && grep -q 'proxy for the macOS gate' '$tmp/out'"
check "the digest is short" bash -c "test \$(wc -c < '$tmp/out') -lt 9200"
check "failures.tsv lists one line per failure: the test, the first error line and the failing source line (no number, no duration)" bash -c "test \$(wc -l < '$state/e2e/last-failures.tsv' | tr -d ' ') = 2 && head -n 1 '$state/e2e/last-failures.tsv' | grep -q \$'^tests/e2e/worktree-jump-palette-new-worktree-discovery.spec.ts:89:5\\tCmd+J shows where .*\\tError: expect(locator).toHaveAttribute(expected) failed\\tawait expect(rows.nth(1)).toHaveAttribute(.aria-selected., .true.)\$' && sed -n 2p '$state/e2e/last-failures.tsv' | grep -q \$'\\t.toMatchObject({\$'"
check "the verdict is recorded for the stop check" test "$(cat "$state/e2e/last-verdict")" = RED

echo "no spec ran"
run build-fail tests/e2e/a.spec.ts
check "a failed electron-vite build: exit 3, NOT RUN, no Playwright call" bash -c "test $rc = 3 && head -n 1 '$tmp/out' | grep -q '^AGENT-E2E: NOT RUN. No spec ran: the build stage exited with code 1' && ! grep -q 'playwright test' '$CALLS'"
check "it shows the build error and says to fix it first" bash -c "grep -q 'Rollup failed to resolve import' '$tmp/out' && grep -q 'do not edit specs for it' '$tmp/out'"
run cli-fail tests/e2e/a.spec.ts
check "a CLI typecheck error: exit 3, NOT RUN, with the TS error" bash -c "test $rc = 3 && head -n 1 '$tmp/out' | grep -q 'NOT RUN. No spec ran: the cli stage' && grep -q 'error TS2322' '$tmp/out' && ! grep -q 'playwright test' '$CALLS'"
run runtime-fail tests/e2e/a.spec.ts
check "a runtime that cannot be prepared: exit 3 and nothing after it ran" bash -c "test $rc = 3 && grep -q 'the runtime stage' '$tmp/out' && ! grep -q 'electron-vite' '$CALLS'"
run global-setup tests/e2e/a.spec.ts
check "Playwright failing before any spec (global setup): NOT RUN, with the error" bash -c "test $rc = 3 && grep -q 'before it ran a spec' '$tmp/out' && grep -q 'ENOSPC' '$tmp/out'"

echo "the time budget and signals"
t0="$(date +%s)"
rc=0; AGENT_E2E_TIMEOUT=6 SCENARIO=hang bash "$inst/agent-e2e.sh" tests/e2e/a.spec.ts > "$tmp/out" 2> "$tmp/err" || rc=$?
t1="$(date +%s)"
check "a stage that outlives the budget is stopped (exit 3, TIMED OUT) within a few seconds of it" bash -c "test $rc = 3 && head -n 1 '$tmp/out' | grep -q 'TIMED OUT' && test $((t1 - t0)) -lt 25"
sleep 1
check "no process of the stopped stage is left (not the child, not the grandchild)" bash -c "! kill -0 \$(cat '$tmp/grandchild.pid') 2>/dev/null && ! kill -0 \$(cat '$tmp/npx.pid') 2>/dev/null"
check "the lock is released after a timeout" test ! -e "$state/e2e/lock"
rc=0; AGENT_E2E_TIMEOUT=100000 SCENARIO=green bash "$inst/agent-e2e.sh" tests/e2e/a.spec.ts > "$tmp/out" 2> "$tmp/err" || rc=$?
check "the budget is never above 1500 s" grep -q 'budget 1500s' "$tmp/err"

( SCENARIO=hang AGENT_E2E_TIMEOUT=300 bash "$inst/agent-e2e.sh" tests/e2e/a.spec.ts > "$tmp/out" 2> "$tmp/err" ) &
wpid=$!
for _ in $(seq 1 50); do [ -s "$tmp/grandchild.pid" ] && grep -q 'playwright' "$CALLS" 2>/dev/null && break; sleep 0.2; done
sleep 1
check "while one run is in progress a second call is refused" bash -c "SCENARIO=green bash '$inst/agent-e2e.sh' tests/e2e/sub/b.spec.ts > /dev/null 2> '$tmp/err2'; test \$? = 2 && grep -q 'another agent-e2e run is in progress' '$tmp/err2'"
gc="$(cat "$tmp/grandchild.pid")"
kill -TERM "$wpid" 2>/dev/null || true
rc=0; wait "$wpid" || rc=$?
sleep 1
check "a TERM (the Bash tool's own timeout) stops the whole tree, exits 143 and says what to do" bash -c "test $rc = 143 && ! kill -0 $gc 2>/dev/null && grep -q 'timeout 1500000' '$tmp/err'"
check "the lock is released after a TERM" test ! -e "$state/e2e/lock"

echo "the heartbeat for the stall watchdog"
rm -f "$state/heartbeat"
rc=0; AGENT_E2E_HEARTBEAT_SECONDS=1 SCENARIO=short bash "$inst/agent-e2e.sh" tests/e2e/a.spec.ts > "$tmp/out" 2> "$tmp/err" || rc=$?
check "the state dir's heartbeat file grows while a run is going" bash -c "test $rc = 0 && test \$(wc -l < '$state/heartbeat' | tr -d ' ') -ge 2"
# The heartbeat must not outlive a wrapper that was killed without a trap (SIGKILL): a heartbeat that goes on hides a stalled round.
rm -f "$state/heartbeat"
AGENT_E2E_HEARTBEAT_SECONDS=1 SCENARIO=hang bash "$inst/agent-e2e.sh" tests/e2e/a.spec.ts > /dev/null 2> /dev/null &
kpid=$!
sleep 3
n1="$(wc -l < "$state/heartbeat" 2>/dev/null | tr -d ' ')"
kill -KILL "$kpid" 2>/dev/null || true
wait "$kpid" 2>/dev/null || true
sleep 2.5
n2="$(wc -l < "$state/heartbeat" | tr -d ' ')"
sleep 2.5
n3="$(wc -l < "$state/heartbeat" | tr -d ' ')"
[ ! -s "$tmp/grandchild.pid" ] || kill -KILL "$(cat "$tmp/grandchild.pid")" 2>/dev/null || true
rm -rf "${state:?}/e2e/lock"
check "a wrapper killed by SIGKILL leaves no heartbeat behind: the file stops growing (grew to $n1, then $n2, then $n3)" bash -c "test '$n1' -ge 1 && test '$n3' = '$n2'"
check "the last three runs are kept and no more" bash -c "test \$(ls -d '$state'/e2e/run-* | wc -l | tr -d ' ') -le 3"

echo
if [ "$fails" -eq 0 ]; then echo "all checks passed"; else echo "$fails check(s) FAILED"; exit 1; fi
