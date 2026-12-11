#!/usr/bin/env bash
# agent-e2e.sh SPEC...: run Playwright specs the way the e2e gate does and print a SHORT digest, for the cloud agent of the upstream sync.
# Until now a repair round could not run a spec ("there is no display here"), so it edited specs blind, and a spec is ONE long test with many
# `test.step` blocks: each gate run shows only the FIRST red assertion, so three rounds fixed one assertion each and ran out (PR #118).
#
# What it does, in order, each stage with the time that is left of ONE budget (AGENT_E2E_TIMEOUT, default 900 s, never above 1500):
#   runtime     pnpm run ensure:electron-runtime            (the native modules for Electron; cheap when current, warmed by setup)
#   build       VITE_EXPOSE_STORE=true npx electron-vite build --mode e2e      (the gate's own command; rebuilt on every call, the model edits source)
#   cli         pnpm run build:cli                          (Playwright's global setup would run it, with a typecheck: a TS error in the CLI used to
#                                                            end a whole e2e run before any spec, which no log showed as "no spec ran")
#   playwright  xvfb-run --auto-servernum --server-args="-screen 0 1920x970x24" npx playwright test SPEC... --config tests/playwright.config.ts
#               --project=electron-headless --workers=1 --trace=off --reporter=list     (the gate's command on a macOS-sized screen; ORCA_BACKGROUND_LAUNCH=1 SKIP_BUILD=1)
# and prints: the verdict (GREEN, RED, or NOT RUN with the stage that failed: no spec ran then, fix that first), the counts, per failing test its
# title, the failing line and the first error lines (gate_details e2e), and the absolute paths of each failure's error-context.md (a text page snapshot; no screenshot: the model is not known to accept images)
# for the model to Read. The full log of the run is kept in a file whose path is on the last line (a `# ` line: the stop check ignores those).
# Exit: 0 green, 1 red, 3 not run (a stage failed or timed out), 2 refused (bad arguments, wrong user, no Xvfb, not installed).
#
# Installed ROOT-OWNED by agent-sandbox.sh setup (install_e2e) under $AGENT_TOOLS_DIR/e2e next to lib.sh, gate-details.sh and agent-e2e.conf, and
# run by the model (and by agent-stop-check.sh) as the sandbox user. The conf names the sandbox user, the sandbox copy and the state dir: the
# script works on THAT copy whatever directory the caller is in, refuses any other user and refuses to run when the conf is missing (no
# environment variable switches a check off). It needs no API key and no `claude` CLI, so it can be probed alone on a Linux runner:
#   agent-sandbox.sh setup (no key), then `sudo -u agentrun env -i PATH=... /opt/agent-tools/bin/agent-e2e tests/e2e/<name>.spec.ts`.
# Never run outside the sandbox: it executes the repository's own code (the app and the specs).
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd -P)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"
# shellcheck source=gate-details.sh
. "$HERE/gate-details.sh"

refuse() { printf 'agent-e2e: %s\n' "$*" >&2; exit 2; }
conf_get() { [ -f "$HERE/agent-e2e.conf" ] || return 0; awk -F= -v k="$1" '$1 == k { sub(/^[^=]*=/, ""); print; exit }' "$HERE/agent-e2e.conf"; }
num_or() { case "$1" in '' | *[!0-9]*) printf '%s' "$2" ;; *) printf '%s' "$1" ;; esac; }

[ "$#" -gt 0 ] || refuse "usage: agent-e2e tests/e2e/<name>.spec.ts [more specs] (at most 12). Call it with the Bash tool's timeout set to 1500000."
case "$1" in -h | --help) sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;; esac

[ -f "$HERE/agent-e2e.conf" ] || refuse "not installed here: no agent-e2e.conf next to the script (agent-sandbox.sh setup installs it)"
RUN_AS="$(conf_get RUN_AS)"
REPO="$(conf_get REPO)"
STATE_DIR="$(conf_get STATE_DIR)"
[ -n "$RUN_AS" ] && [ -n "$REPO" ] && [ -d "$REPO" ] || refuse "agent-e2e.conf is incomplete or the sandbox copy is missing"
[ "$(id -un)" = "$RUN_AS" ] || refuse "this tool runs only as the sandbox user ($RUN_AS), not as $(id -un)"
command -v xvfb-run >/dev/null 2>&1 || refuse "xvfb-run is not installed on this machine, so no Playwright spec can run here"
command -v pgrep >/dev/null 2>&1 || log "agent-e2e: pgrep is missing; a timeout will stop only the direct child"
cd "$REPO"
REPO="$(pwd -P)"

# The specs: tests/e2e/**/*.spec.ts that exist as regular files in the sandbox copy, no symlink on the way, at most 12, each once.
specs=()
for s in "$@"; do
  case "$s" in tests/e2e/*.spec.ts) ;; *) refuse "not a Playwright spec under tests/e2e: $s" ;; esac
  case "$s" in *[!A-Za-z0-9._/@+-]* | *//* | */./* | */../* | */.. | .*) refuse "unsafe spec path: $s" ;; esac
  [ -f "$s" ] && [ ! -L "$s" ] || refuse "no such spec file in the sandbox copy: $s"
  [ "$(cd "$(dirname "$s")" && pwd -P)" = "$REPO/$(dirname "$s")" ] || refuse "the path goes through a symlink: $s"
  case " ${specs[*]-} " in *" $s "*) continue ;; esac
  specs+=("$s")
done
[ "${#specs[@]}" -le 12 ] || refuse "at most 12 spec files per call (got ${#specs[@]}): the budget is one run of a few minutes"

TOTAL="$(num_or "${AGENT_E2E_TIMEOUT:-}" 900)"
[ "$TOTAL" -ge 5 ] || TOTAL=5
[ "$TOTAL" -le 1500 ] || TOTAL=1500
BUILD_CAP="$(num_or "${AGENT_E2E_BUILD_TIMEOUT:-}" 600)"
HEARTBEAT_EVERY="$(num_or "${AGENT_E2E_HEARTBEAT_SECONDS:-}" 30)"
[ "$HEARTBEAT_EVERY" -ge 1 ] || HEARTBEAT_EVERY=30

# Everything this run writes outside the repository: one directory per run, the last three kept. Without a state dir (a stripped conf) a temp dir.
if [ -n "$STATE_DIR" ] && [ -d "$STATE_DIR" ]; then E2E_DIR="$STATE_DIR/e2e"; else E2E_DIR="$(mktemp -d)/e2e"; STATE_DIR=""; fi
mkdir -p "$E2E_DIR"
LOCK="$E2E_DIR/lock"
if ! mkdir "$LOCK" 2>/dev/null; then
  old="$(cat "$LOCK/pid" 2>/dev/null || true)"
  if [ -n "$old" ] && kill -0 "$old" 2>/dev/null; then refuse "another agent-e2e run is in progress (pid $old); wait for it to finish"; fi
  rm -rf "${LOCK:?}"
  mkdir "$LOCK" 2>/dev/null || refuse "cannot take the run lock $LOCK"
fi
printf '%s\n' "$$" > "$LOCK/pid"
N=1
if [ -s "$E2E_DIR/counter" ]; then N=$(( $(num_or "$(cat "$E2E_DIR/counter")" 0) + 1 )); fi
printf '%s\n' "$N" > "$E2E_DIR/counter"
RUN_DIR="$E2E_DIR/run-$N"
mkdir -p "$RUN_DIR"
FULL="$RUN_DIR/full.log"
: > "$FULL"
for st in runtime build cli playwright; do : > "$RUN_DIR/$st.log"; done
for old in "$E2E_DIR"/run-*; do
  [ -d "$old" ] || continue
  on="${old##*/run-}"
  case "$on" in '' | *[!0-9]*) continue ;; esac
  [ "$on" -gt $((N - 3)) ] || rm -rf "${old:?}"
done

# ---- the process tree: a stop (the Bash tool's timeout, our own) must not leave Electron or Xvfb running --------------------------------------------
HB_PID="" STAGE_PID=""
cleanup() {
  trap - EXIT TERM INT HUP
  [ -z "$STAGE_PID" ] || kill_tree "$STAGE_PID"
  [ -z "$HB_PID" ] || kill "$HB_PID" 2>/dev/null || true
  rm -rf "${LOCK:?}"
}
trap cleanup EXIT
trap 'echo "agent-e2e: stopped by a signal (the Bash tool timeout is probably too short: call it with timeout 1500000)" >&2; exit 143' TERM INT HUP

# A heartbeat for the round's stall watchdog (agent-round.sh run): a tool call is silent in the CLI's transcript until it returns, and this one can
# take 25 minutes. The watchdog counts the growth of this file as activity.
if [ -n "$STATE_DIR" ]; then
  # It ends with the wrapper, however the wrapper ends (it checks for its parent): a SIGKILL must not leave a heartbeat that hides a stall.
  WRAPPER_PID=$$
  ( while kill -0 "$WRAPPER_PID" 2>/dev/null; do printf 'e2e %s\n' "$(date +%s)" >> "$STATE_DIR/heartbeat" 2>/dev/null || true; sleep "$HEARTBEAT_EVERY"; done ) < /dev/null > /dev/null 2>&1 &
  HB_PID=$!
  disown "$HB_PID" 2>/dev/null || true # no "Terminated" notice when it is stopped
fi

# ---- the environment: the gate's, hermetic ---------------------------------------------------------------------------------------------------
for v in $(env | cut -d= -f1 | grep '^ORCA_' || true); do unset "$v"; done
export ORCA_BACKGROUND_LAUNCH=1 SKIP_BUILD=1 CI=true

START="$(date +%s)"
DEADLINE=$((START + TOTAL))
FAILED_STAGE="" FAILED_WHY="" PW_RC=""
printf 'agent-e2e: run %s started (%s spec file(s), budget %ss). This takes minutes: the Bash tool must allow it (timeout 1500000).\n' "$N" "${#specs[@]}" "$TOTAL" >&2

# run_stage NAME CAP CMD...: run it in the background, stop it at its cap or at the run's deadline, record its exit status in STAGE_RC.
STAGE_RC=0
run_stage() {
  local name="$1" cap="$2" left now stop_at pid timed_out=0; shift 2
  STAGE_RC=0
  now="$(date +%s)"; left=$((DEADLINE - now))
  if [ "$left" -lt 2 ]; then STAGE_RC=124; FAILED_WHY="the time budget of ${TOTAL}s was used up before the $name stage"; : > "$RUN_DIR/$name.log"; return 0; fi
  [ "$cap" -le "$left" ] || cap="$left"
  stop_at=$((now + cap))
  printf '=== stage %s (limit %ss) ===\n' "$name" "$cap" >> "$FULL"
  : > "$RUN_DIR/$name.log"
  ( "$@" ) > "$RUN_DIR/$name.log" 2>&1 < /dev/null &
  pid=$!; STAGE_PID=$pid
  while kill -0 "$pid" 2>/dev/null; do
    if [ "$(date +%s)" -ge "$stop_at" ]; then
      kill_tree "$pid"
      timed_out=1; FAILED_WHY="the $name stage hit its time limit of ${cap}s and was stopped"
      break
    fi
    sleep 1
  done
  wait "$pid" 2>/dev/null || STAGE_RC=$?
  [ "$timed_out" -eq 0 ] || STAGE_RC=124
  STAGE_PID=""
  cat "$RUN_DIR/$name.log" >> "$FULL"
  printf '=== stage %s: exit %s ===\n' "$name" "$STAGE_RC" >> "$FULL"
}
stage_ok() { # NAME CAP CMD...: run a stage; on a failure remember it (the first one) and return 1
  local name="$1"
  run_stage "$@"
  if [ "$STAGE_RC" -ne 0 ]; then FAILED_STAGE="$name"; [ -n "$FAILED_WHY" ] || FAILED_WHY="the $name stage exited with code $STAGE_RC"; return 1; fi
}

# The virtual display is the macOS gate's: the app sizes its first window to the primary work area, and the failure screenshots of the macOS
# gate are 1920 x 970 (measured on the v1.4.304 sync, run 48670357319). xvfb-run's own default (1280x1024) gave the sidebar, the Activity
# pane and every card or popover over them another geometry, so a red that came from one of them (a card over the list that swallows a
# wheel) stayed GREEN here, the model could not see it and edited the spec blind. AGENT_E2E_SCREEN (WxHxDEPTH) overrides it; anything else is ignored.
SCREEN="${AGENT_E2E_SCREEN:-}"
case "$SCREEN" in [1-9][0-9][0-9]x[1-9][0-9][0-9]x24 | [1-9][0-9][0-9][0-9]x[1-9][0-9][0-9]x24 | [1-9][0-9][0-9]x[1-9][0-9][0-9][0-9]x24 | [1-9][0-9][0-9][0-9]x[1-9][0-9][0-9][0-9]x24) ;; *) SCREEN="1920x970x24" ;; esac

rm -rf "${REPO:?}/test-results" "${REPO:?}/playwright-report"
if stage_ok runtime 600 pnpm run ensure:electron-runtime \
  && stage_ok build "$BUILD_CAP" env VITE_EXPOSE_STORE=true npx electron-vite build --mode e2e \
  && stage_ok cli 300 pnpm run build:cli; then
  run_stage playwright "$TOTAL" xvfb-run --auto-servernum "--server-args=-screen 0 $SCREEN" \
    npx playwright test "${specs[@]}" --config tests/playwright.config.ts --project=electron-headless --workers=1 --trace=off --reporter=list
  PW_RC="$STAGE_RC"
  if [ "$PW_RC" -eq 124 ]; then FAILED_STAGE="playwright"; fi
fi
ELAPSED=$(( $(date +%s) - START ))

# ---- the digest ----------------------------------------------------------------------------------------------------------------------------------
# failures.tsv: one line per failed test, `spec:line:col<TAB>title<TAB>first error line<TAB>the failing source line` (its text, without its number), with
# nothing that changes between two runs of the same failure (no duration, no id): the stop check signs it, without the line and column of the test, to
# tell a repeated failure from progress. The source line is what tells "the same assertion is still red" from "the test got past it and fails at the next
# one": both have the same title and the same first error line.
PW_CLEAN="$RUN_DIR/playwright.clean.log"
gate_details_clean < "$RUN_DIR/playwright.log" > "$PW_CLEAN" 2>/dev/null || : > "$PW_CLEAN"
perl -e '
  my ($h, $e, $c);
  my $out = sub { print "$h\t$e\t$c\n" if defined $h };
  while (my $l = <STDIN>) {
    chomp $l;
    if ($l =~ /^\s{0,4}\d+\) \[[^\]]+\] \xe2\x80\xba (\S+?:\d+:\d+) \xe2\x80\xba (.*?)\s*$/) {
      $out->(); ($h, $e, $c) = ("$1\t$2", "", ""); next
    }
    if (defined $h && $e eq "" && $l =~ /^\s+((?:Error|TimeoutError|Test timeout|expect\().*)$/) { $e = substr($1, 0, 200); next }
    if (defined $h && $c eq "" && $l =~ /^\s+> \d+ \|\s?(.*)$/) { ($c = substr($1, 0, 200)) =~ s/^\s+|\s+$//g; next }
    if (defined $h && $l =~ /^\s{0,4}\d+ (?:failed|passed|flaky|skipped|did not run)\b/) { $out->(); undef $h }
  }
  $out->();' < "$PW_CLEAN" > "$RUN_DIR/failures.tsv" 2>/dev/null || : > "$RUN_DIR/failures.tsv"
count() { sed -n -E "s/^[[:space:]]{0,4}([0-9]+) $1([[:space:]]|\$).*/\1/p" "$PW_CLEAN" | tail -n 1; }
FAILED_N="$(count failed)"; PASSED_N="$(count passed)"; FLAKY_N="$(count flaky)"; SKIPPED_N="$(count skipped)"; NORUN_N="$(count 'did not run')"
RAN=0
if grep -q -E '^[[:space:]]*Running [0-9]+ tests? using' "$PW_CLEAN" || [ -n "${FAILED_N:-}${PASSED_N:-}${FLAKY_N:-}" ]; then RAN=1; fi

VERDICT=""
if [ -n "$FAILED_STAGE" ] && [ "$FAILED_STAGE" != playwright ]; then VERDICT=NOT-RUN
elif [ "$FAILED_STAGE" = playwright ]; then VERDICT=TIMED-OUT
elif [ "$PW_RC" = 0 ]; then VERDICT=GREEN
elif [ "$RAN" -eq 1 ]; then VERDICT=RED
else VERDICT=NOT-RUN; FAILED_STAGE="playwright"; FAILED_WHY="Playwright exited with code $PW_RC before it ran a spec (a config or global-setup error)"
fi
cp "$RUN_DIR/failures.tsv" "$E2E_DIR/last-failures.tsv" 2>/dev/null || : > "$E2E_DIR/last-failures.tsv"
printf '%s\n' "$VERDICT" > "$E2E_DIR/last-verdict"

# The files to read, from the Playwright log (absolute: the model reads them with the Read tool).
evidence() {
  { sed -n -E 's/^[[:space:]]*Error Context: (test-results\/[^[:space:]]+)$/\1/p' "$PW_CLEAN"
  } | awk '!seen[$0]++' | while IFS= read -r f; do
    case "$f" in *..*) continue ;; esac
    if [ -f "$REPO/$f" ]; then printf '%s\n' "$REPO/$f"; fi
  done | sed -n '1,12p'
}

{
  case "$VERDICT" in
    GREEN) echo "AGENT-E2E: GREEN. ${PASSED_N:-0} passed${FLAKY_N:+, $FLAKY_N flaky}${SKIPPED_N:+, $SKIPPED_N skipped}: ${specs[*]}" ;;
    RED) echo "AGENT-E2E: RED. ${FAILED_N:-?} failed, ${PASSED_N:-0} passed${FLAKY_N:+, $FLAKY_N flaky}${SKIPPED_N:+, $SKIPPED_N skipped}${NORUN_N:+, $NORUN_N did not run}: ${specs[*]}" ;;
    TIMED-OUT) echo "AGENT-E2E: TIMED OUT. The Playwright stage hit the run's budget (${TOTAL}s): ${specs[*]}. A spec that waits for something that never comes is red, not slow: read the failures below, or run fewer specs." ;;
    NOT-RUN) echo "AGENT-E2E: NOT RUN. No spec ran: $FAILED_WHY. This is a build or setup problem, not a failing spec: fix it first, do not edit specs for it." ;;
  esac
  case "$FAILED_STAGE" in
    build | runtime) echo; echo "First errors of the $FAILED_STAGE stage:"; GATE_DETAILS_BYTES=3500 gate_details "e2e-$FAILED_STAGE" "$RUN_DIR/$FAILED_STAGE.log" ;;
    cli) echo; echo "The bundled CLI does not build (pnpm run build:cli, which typechecks): the errors are of the same kind as pnpm tc's."; GATE_DETAILS_BYTES=3500 gate_details typecheck "$RUN_DIR/cli.log" ;;
  esac
  if [ "$VERDICT" = RED ] || [ "$VERDICT" = TIMED-OUT ] || { [ "$VERDICT" = NOT-RUN ] && [ "$FAILED_STAGE" = playwright ]; }; then
    echo
    GATE_DETAILS_BYTES=4500 gate_details e2e "$RUN_DIR/playwright.log"
    ev="$(evidence || true)"
    if [ -n "$ev" ]; then echo; echo "Evidence of the failures, read these with the Read tool (error-context.md is the page's accessibility snapshot at the moment of failure):"; printf '%s\n' "$ev"; fi
    echo
    echo "Reminder: one failing line is the FIRST red assertion of a test; the steps after it have not run. Search the whole spec and its helpers for every place that makes the same assumption before you edit. This run is Linux under Xvfb, a proxy for the macOS gate: a red that is only a Linux layout, scroll or focus difference is to be reported, not chased. A spec that was red on the macOS gate and is GREEN here has a cause this run cannot show: never lower an expected value or matcher to make it pass (the macOS check would then pass a test that no longer checks anything); remove what the macOS evidence shows in the way, or make no edit and say so."
  fi
} | trunc_bytes 8500 > "$RUN_DIR/digest.txt"
cat "$RUN_DIR/digest.txt"
echo "# elapsed ${ELAPSED}s; full log: $FULL"

case "$VERDICT" in GREEN) exit 0 ;; RED) exit 1 ;; *) exit 3 ;; esac
