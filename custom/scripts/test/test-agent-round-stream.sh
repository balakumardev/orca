#!/usr/bin/env bash
# Test for the transcript and the stall watchdog of `agent-round.sh run` (sandbox variant, fake sudo, a stub model that prints stream-json events):
#   - the CLI is run with `--output-format stream-json --verbose`, and agent-out.json keeps the SHAPE of the old `--output-format json` record
#     (the stream's final `result` event, unchanged);
#   - a CLI cut off before its result (the wall clock, here: exit 124 after a half-written line) leaves a `partial` record rebuilt from the
#     transcript, with turns and a lower bound of the tokens;
#   - the transcript is scanned for the key like every other CLI output, uploaded in the round's directory, and cut to head and tail when long;
#   - a CLI that goes silent is stopped (no transcript growth and no heartbeat of a long tool call for AGENT_STALL_SECONDS), its edits stay,
#     and ONE fresh attempt follows when the wall clock has room: its prompt says what happened, the tokens of both attempts are added;
#   - a long tool call that heartbeats (agent-e2e.sh, the stop check) is not a stall; AGENT_STALL_SECONDS=0 turns the watchdog off;
#   - what the sandbox staged of the previous round's check output is appended to the prompt the CLI reads, and only to that copy.
# The OS-user separation itself is covered by the container test. Run: bash custom/scripts/test/test-agent-round-stream.sh   (needs git, jq, node, curl; about 1 minute)
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
scripts="$(cd "$here/.." && pwd)"
for tool in git jq node curl; do command -v "$tool" >/dev/null 2>&1 || { echo "missing tool: $tool"; exit 2; }; done
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid
unset GITHUB_OUTPUT GITHUB_STEP_SUMMARY AGENT_STALL_SECONDS AGENT_WALL_SECONDS AGENT_STALL_RESTART_MIN_SECONDS AGENT_TRANSCRIPT_MAX_BYTES

FAKE_KEY="fake-key-0123456789abcdefghijklmnopqrstuvwxyz"
fails=0
ok() { printf 'ok   %s\n' "$1"; }
bad() { printf 'FAIL %s\n' "$1"; fails=$((fails + 1)); }
check() { local name="$1"; shift; if "$@" >/dev/null 2>&1; then ok "$name"; else bad "$name"; fi; }
# shellcheck source=../lib.sh
. "$scripts/lib.sh"

bin="$tmp/bin"; mkdir -p "$bin"
# A fake sudo that only drops its own options (kill and pkill do nothing: the stall path then has to stop the model from this side), a fake timeout
# that does not wait (macOS has none; the wall clock is simulated by the stub exiting 124), and the stub model.
cat > "$bin/sudo" <<'S'
#!/usr/bin/env bash
echo "$*" >> "$(dirname "$0")/sudo.calls"
while [ $# -gt 0 ]; do case "$1" in -n|-H) shift ;; -u) shift 2 ;; pkill|kill) exit 0 ;; *) break ;; esac; done
exec "$@"
S
cat > "$bin/timeout" <<'S'
#!/usr/bin/env bash
if [ "$1" = -k ]; then shift 2; fi
shift
exec "$@"
S
cat > "$bin/claude" <<'S'
#!/usr/bin/env bash
set -euo pipefail
d="$(dirname "$0")"
n=$(( $(cat "$d/n" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$d/n"
cat > "$d/seen.prompt.$n"
printf '%s\n' "$*" > "$d/seen.args"
mode="$(cat "$d/mode")"; state="$(cat "$d/state")"
ev() { printf '%s\n' "$1"; }
sys='{"type":"system","subtype":"init","session_id":"s1"}'
a1='{"type":"assistant","message":{"id":"m1","role":"assistant","content":[{"type":"text","text":"looking"}],"usage":{"input_tokens":100,"output_tokens":1,"cache_read_input_tokens":50}}}'
a1b='{"type":"assistant","message":{"id":"m1","role":"assistant","content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"ls"}}],"usage":{"input_tokens":100,"output_tokens":7,"cache_read_input_tokens":50}}}'
u1='{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"a.ts"}]}}'
a2='{"type":"assistant","message":{"id":"m2","role":"assistant","content":[{"type":"text","text":"done"}],"usage":{"input_tokens":120,"output_tokens":9,"cache_read_input_tokens":60}}}'
res='{"type":"result","subtype":"success","is_error":false,"duration_ms":1234,"num_turns":2,"result":"all done","stop_reason":"end_turn","total_cost_usd":0.01,"usage":{"input_tokens":220,"output_tokens":16,"cache_read_input_tokens":110,"cache_creation_input_tokens":0},"modelUsage":{"m":{"inputTokens":220,"outputTokens":16,"cacheReadInputTokens":110}}}'
case "$mode" in
  ok) ev "$sys"; ev "$a1"; ev "$a1b"; ev "$u1"; ev "$a2"; ev "$res"; printf 'edit %s\n' "$n" >> src/a.ts ;;
  refused) ev "$sys"; ev '{"type":"result","subtype":"success","is_error":true,"api_error_status":402,"num_turns":1,"result":"API Error: 402","usage":{"input_tokens":0,"output_tokens":0}}'; exit 1 ;;
  cut) ev "$sys"; ev "$a1"; ev "$a1b"; ev "$u1"; ev "$a2"; printf '{"type":"assistant","message":{"id":"m3","con'; printf 'edit cut\n' >> src/a.ts; exit 124 ;;
  stall-once)
    if [ "$n" = 1 ]; then ev "$sys"; ev "$a1"; ev "$a1b"; printf 'edit 1\n' >> src/a.ts; echo "$$" > "$d/stalled.pid"; exec sleep 120
    else ev "$sys"; ev "$a2"; ev "$res"; printf 'edit 2\n' >> src/a.ts; fi ;;
  stall-always) ev "$sys"; ev "$a1"; exec sleep 120 ;;
  heartbeat) ev "$sys"; ev "$a1"; for _ in 1 2 3 4 5 6 7 8; do echo "e2e $(date +%s)" >> "$state/heartbeat"; sleep 1; done; ev "$a2"; ev "$res" ;;
  silent-slow) ev "$sys"; sleep 6; ev "$a2"; ev "$res" ;;
  leak) ev "$sys"; printf '{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t9","content":"%s"}]}}\n' "$(cat "$d/key")"; ev "$a2"; ev "$res" ;;
  many) ev "$sys"; for i in $(seq 1 300); do printf '{"type":"assistant","message":{"id":"m%s","role":"assistant","content":[{"type":"text","text":"%s"}],"usage":{"input_tokens":1,"output_tokens":1}}}\n' "$i" "line $i of a long working session"; done; ev "$res" ;;
esac
S
chmod +x "$bin/sudo" "$bin/timeout" "$bin/claude"
printf '%s' "$FAKE_KEY" > "$bin/key"

real="$tmp/real"; state="$tmp/state"; ev_dir="$tmp/evidence"
mkdir -p "$real/src" "$state" "$ev_dir/gates/gates-1-static/logs"
(cd "$real" && git init -q -b main . && printf 'original\n' > src/a.ts && git add -A && git commit -q -m base)
printf '%s' "$state" > "$bin/state"
printf '5 gates/gates-1-static/logs/unit.log\n' > "$ev_dir/INDEX.txt"; printf 'log\n' > "$ev_dir/gates/gates-1-static/logs/unit.log"

# scenario NAME MODE [ENV=VALUE...]: a fresh sandbox copy and output directory, then `run`; the results are in $tmp/NAME.out (the round's directory) and $tmp/NAME.log
rc=0
scenario() {
  local name="$1" mode="$2"; shift 2
  local out="$tmp/$name.out" sbx="$tmp/$name.sandbox"
  rm -rf "$out" "$sbx" "$tmp/$name.runner" "$bin/n" "$bin/seen.prompt."* "$bin/stalled.pid" "$state/heartbeat"; mkdir -p "$out" "$sbx"
  cp -a "$real" "$sbx/repo"
  jq -n -c --arg repo "$sbx/repo" --arg path "$bin:$PATH" --arg state "$state" --argjson ev "${EVIDENCE_JSON:-null}" \
    '{user: "agentrun", repo: $repo, path: $path, dependencies_installed: true, stop_hook: {installed: false, state_dir: $state}} + (if $ev == null then {} else {evidence: $ev} end)' > "$out/sandbox.json"
  jq -n -c --argjson wall "${WALL:-3600}" '{model: "m", tier: "flash", mode: "first", round: 1, wall_seconds: $wall, files: 1, skip: false}' > "$out/agent-plan.json"
  printf 'the prompt\n' > "$out/agent-prompt.txt"
  printf '%s' "$mode" > "$bin/mode"
  rc=0
  ( cd "$real" && env "$@" PATH="$bin:$PATH" SYNC_OUT="$out" TOOLS_DIR="$scripts" ROUND=1 MODE=first TIER=flash RUNNER_TEMP="$tmp/$name.runner" AGENT_SANDBOX=1 \
      OCGO_API_KEY="$FAKE_KEY" AGENT_STALL_POLL_SECONDS=1 bash "$scripts/agent-round.sh" run > "$tmp/$name.log" 2>&1 ) || rc=$?
  [ "$rc" = 0 ] || { echo "    (step exit $rc)"; sed 's/^/    /' "$tmp/$name.log" | tail -n 6; }
}
runj() { jq -r "$2" "$tmp/$1.out/agent-run.json"; }
outj() { jq -r "$2" "$tmp/$1.out/agent-out.json"; }

echo "a normal run: the stream's result event is agent-out.json, unchanged"
scenario ok ok
check "the step exits 0" test "$rc" = 0
check "the CLI runs with stream-json and verbose" bash -c "grep -q -- '--output-format stream-json --verbose' '$bin/seen.args' && ! grep -q -- '--output-format json' '$bin/seen.args'"
check "agent-out.json is exactly the result event of the stream (same keys, same values)" bash -c "diff <(jq -S . '$tmp/ok.out/agent-out.json') <(printf '%s\n' '{\"type\":\"result\",\"subtype\":\"success\",\"is_error\":false,\"duration_ms\":1234,\"num_turns\":2,\"result\":\"all done\",\"stop_reason\":\"end_turn\",\"total_cost_usd\":0.01,\"usage\":{\"input_tokens\":220,\"output_tokens\":16,\"cache_read_input_tokens\":110,\"cache_creation_input_tokens\":0},\"modelUsage\":{\"m\":{\"inputTokens\":220,\"outputTokens\":16,\"cacheReadInputTokens\":110}}}' | jq -S .)"
check "agent_usage_tokens reads it as before" test "$(agent_usage_tokens "$tmp/ok.out/agent-out.json")" = "220 110 0 16"
check "the run record: one attempt, no stall, no partial" bash -c "test \"\$(jq -c '[(.attempts | length), .stalled, .restarted, .partial]' '$tmp/ok.out/agent-run.json')\" = '[1,false,false,false]'"
check "the transcript is in the round's directory: a marker for the attempt, then every event" bash -c "test \"\$(head -n 1 '$tmp/ok.out/agent-transcript.jsonl')\" = '{\"type\":\"attempt_start\",\"file\":\"agent-out.stream.1.jsonl\"}' && test \"\$(wc -l < '$tmp/ok.out/agent-transcript.jsonl' | tr -d ' ')\" = 7 && tail -n 1 '$tmp/ok.out/agent-transcript.jsonl' | grep -q '\"type\":\"result\"'"
check "the run record names the transcript's size" bash -c "test \"\$(jq -c '[.transcript.cut, (.transcript.bytes > 500)]' '$tmp/ok.out/agent-run.json')\" = '[false,true]'"
check "a clean run: the scan found no key" bash -c "grep -q key_leaks '$tmp/ok.out/agent-run.json' && test \"\$(jq .key_leaks '$tmp/ok.out/agent-run.json')\" = 0"
check "the model's edit landed in the copy only" bash -c "grep -q 'edit 1' '$tmp/ok.sandbox/repo/src/a.ts' && test \"\$(cat '$real/src/a.ts')\" = original"
scenario refused refused
check "an API refusal in the stream keeps its fields in agent-out.json" bash -c "test \"\$(jq -c '[.is_error, .api_error_status, .num_turns]' '$tmp/refused.out/agent-out.json')\" = '[true,402,1]' && test \"\$(jq .exit_code '$tmp/refused.out/agent-run.json')\" = 1"

echo "a CLI cut off before its result (the wall clock): a partial record from the transcript"
scenario cut cut
check "exit 124 is recorded" test "$(runj cut .exit_code)" = 124
check "agent-out.json is a partial result: two model calls, the last half-written line skipped" bash -c "test \"\$(jq -c '[.type, .subtype, .partial, .is_error, .num_turns, .tool_calls]' '$tmp/cut.out/agent-out.json')\" = '[\"result\",\"partial\",true,true,2,1]'"
check "the tokens are a lower bound from the last event of each message: 100+120 in, 7+9 out, 50+60 cached" test "$(agent_usage_tokens "$tmp/cut.out/agent-out.json")" = "220 110 0 16"
check "the run record says partial, with the quiet time and the last event time" bash -c "test \"\$(jq -c '[.partial, .stalled, (.quiet_s >= 0), (.last_event_s >= 0)]' '$tmp/cut.out/agent-run.json')\" = '[true,false,true,true]'"
check "the transcript keeps the half-written line as it was" grep -q '"id":"m3","con' "$tmp/cut.out/agent-transcript.jsonl"
check "the edit made before the cut is in the copy" grep -q 'edit cut' "$tmp/cut.sandbox/repo/src/a.ts"

echo "a CLI that goes silent: stopped, edits kept, one fresh attempt, the tokens of both attempts added"
scenario stall1 stall-once AGENT_STALL_SECONDS=3
check "the step exits 0 and the second attempt's result is the round's" bash -c "test $rc = 0 && test \"\$(jq -r .subtype '$tmp/stall1.out/agent-out.json')\" = success && test \"\$(jq .exit_code '$tmp/stall1.out/agent-run.json')\" = 0"
check "the run record: two attempts, the first stalled (exit 125), restarted" bash -c "test \"\$(jq -c '[.stalled, .restarted, (.attempts | length), .attempts[0].stalled, .attempts[0].exit_code, .attempts[1].stalled, .attempts[1].exit_code]' '$tmp/stall1.out/agent-run.json')\" = '[true,true,2,true,125,false,0]'"
check "the quiet time of the stall is recorded (at least the limit)" test "$(runj stall1 '.stall_quiet_s')" -ge 3
check "the stalled CLI is gone (the process tree was stopped from this side)" bash -c "! kill -0 \$(cat '$bin/stalled.pid') 2>/dev/null"
check "the first attempt's edit stayed and the second added its own" bash -c "grep -q 'edit 1' '$tmp/stall1.sandbox/repo/src/a.ts' && grep -q 'edit 2' '$tmp/stall1.sandbox/repo/src/a.ts'"
check "the second prompt is the same prompt plus one line saying an earlier attempt stalled and its edits are in the tree" bash -c "head -n 1 '$bin/seen.prompt.2' | grep -qx 'the prompt' && grep -q 'AN EARLIER ATTEMPT OF THIS ROUND STALLED' '$bin/seen.prompt.2' && grep -q 'git diff' '$bin/seen.prompt.2' && ! grep -q 'STALLED' '$bin/seen.prompt.1'"
check "the output directory's prompt is not changed" test "$(cat "$tmp/stall1.out/agent-prompt.txt")" = "the prompt"
check "the tokens and turns of the stalled attempt are added: 220 + 100 in, 16 + 1 out (a stalled attempt's last message counts), 2 + 1 turns" bash -c "test \"\$(jq -c '[.usage.input_tokens, .usage.output_tokens, .num_turns]' '$tmp/stall1.out/agent-out.json')\" = '[320,23,3]'"
check "the transcript holds both attempts, each with its marker" test "$(grep -c '"type":"attempt_start"' "$tmp/stall1.out/agent-transcript.jsonl")" = 2

scenario stall2 stall-always AGENT_STALL_SECONDS=3
check "a second stall ends the round: exit 125, restarted, two attempts, no third" bash -c "test \"\$(jq -c '[.exit_code, .restarted, (.attempts | length), .stalled, .partial]' '$tmp/stall2.out/agent-run.json')\" = '[125,true,2,true,true]'"
check "the round still has a record of what the model did (a partial result with its turns)" bash -c "test \"\$(jq -c '[.subtype, .num_turns]' '$tmp/stall2.out/agent-out.json')\" = '[\"partial\",2]'"
WALL=10 scenario stall3 stall-always AGENT_STALL_SECONDS=3 AGENT_STALL_RESTART_MIN_SECONDS=900
check "too little wall clock for a restart: one attempt, exit 125, not restarted" bash -c "test \"\$(jq -c '[.exit_code, .restarted, (.attempts | length), .stalled]' '$tmp/stall3.out/agent-run.json')\" = '[125,false,1,true]'"
check "and the log says why" grep -q 'a restart needs 900s' "$tmp/stall3.log"
scenario stall4 stall-always AGENT_STALL_SECONDS=4 AGENT_STALL_RESTART_MIN_SECONDS=999999
check "AGENT_STALL_RESTART_MIN_SECONDS bounds the restart too" test "$(runj stall4 '.attempts | length')" = 1

echo "a long tool call that heartbeats is not a stall"
scenario hb heartbeat AGENT_STALL_SECONDS=4
check "eight seconds of silence in the transcript with a growing heartbeat, limit 4: not stopped" bash -c "test $rc = 0 && test \"\$(jq -c '[.stalled, (.attempts | length), .exit_code]' '$tmp/hb.out/agent-run.json')\" = '[false,1,0]' && test \"\$(jq -r .subtype '$tmp/hb.out/agent-out.json')\" = success"
scenario nohb silent-slow AGENT_STALL_SECONDS=4 AGENT_STALL_RESTART_MIN_SECONDS=999999
check "the same silence with no heartbeat IS a stall at limit 4" test "$(runj nohb .stalled)" = true
scenario off silent-slow AGENT_STALL_SECONDS=0
check "AGENT_STALL_SECONDS=0 turns the watchdog off" bash -c "test \"\$(jq -c '[.stalled, .exit_code]' '$tmp/off.out/agent-run.json')\" = '[false,0]'"
scenario junk ok AGENT_STALL_SECONDS='3; touch /tmp/pwned-$$'
check "a limit that is not a number falls back to the default (and nothing runs)" bash -c "test '$(runj junk .stalled)' = false && test ! -e /tmp/pwned-$$"

echo "the transcript goes through the key scan and is cut to head and tail"
scenario leak leak
check "a key in a tool result of the transcript counts as a leak" bash -c "test \"\$(jq .key_leaks '$tmp/leak.out/agent-run.json')\" -ge 1"
check "no transcript, no stream file and no key anywhere in the artifact directory or the CLI's directory" bash -c "test ! -e '$tmp/leak.out/agent-transcript.jsonl' && ! ls '$tmp/leak.runner'/claude-config-round-1/agent-out.stream.* 2>/dev/null && ! grep -rqF '$FAKE_KEY' '$tmp/leak.out' '$tmp/leak.runner'"
scenario many many AGENT_TRANSCRIPT_MAX_BYTES=4000
check "a long transcript is cut: its first part, a marker saying how much, its last part" bash -c "f='$tmp/many.out/agent-transcript.jsonl'; test \"\$(wc -c < \$f)\" -le 4300 && head -n 1 \$f | grep -q attempt_start && grep -q '\"type\":\"transcript_cut\"' \$f && tail -n 1 \$f | grep -q '\"type\":\"result\"' && grep -q 'line 1 of' \$f && grep -q 'line 300 of' \$f"
check "every kept line is whole JSON" bash -c "jq -e . '$tmp/many.out/agent-transcript.jsonl' > /dev/null"
check "the run record says it was cut" bash -c "test \"\$(jq -c '[.transcript.cut, (.transcript.bytes > 4000)]' '$tmp/many.out/agent-run.json')\" = '[true,true]'"
check "the cut does not change the round's result: agent-out.json is still the result event" test "$(outj many .subtype)" = success

echo "the previous round's full output, as staged by the sandbox, is in the prompt the CLI reads and nowhere else"
EVIDENCE_JSON="$(jq -n -c --arg dir "$ev_dir" '{staged: true, dir: $dir, files: 1, bytes: 4, cut: false}')" scenario evid ok
check "the CLI's prompt is the prompt plus a block naming the directory" bash -c "head -n 1 '$bin/seen.prompt.1' | grep -qx 'the prompt' && grep -q 'FULL OUTPUT OF THE PREVIOUS CHECKS' '$bin/seen.prompt.1' && grep -q -F '$ev_dir' '$bin/seen.prompt.1' && grep -q 'INDEX.txt' '$bin/seen.prompt.1'"
check "the round's prompt file is the original one" test "$(cat "$tmp/evid.out/agent-prompt.txt")" = "the prompt"
check "the evidence directory is a working directory of the CLI (--restricted confines the file tools to those), once" bash -c "test \"\$(grep -o -F -e '--add-dir $ev_dir' '$bin/seen.args' | wc -l | tr -d ' ')\" = 1"
EVIDENCE_JSON="$(jq -n -c --arg dir "$tmp/no-such-dir" '{staged: true, dir: $dir, files: 1, bytes: 4, cut: false}')" scenario evid2 ok
check "staged evidence that is not there: the prompt is untouched and no directory is added" bash -c "test \"\$(cat '$bin/seen.prompt.1')\" = 'the prompt' && ! grep -q -- '--add-dir' '$bin/seen.args'"
scenario evid3 ok
check "no evidence in sandbox.json: the prompt is untouched and no directory is added" bash -c "test \"\$(cat '$bin/seen.prompt.1')\" = 'the prompt' && ! grep -q -- '--add-dir' '$bin/seen.args'"
EVIDENCE_JSON='{"staged":false,"why":"x"}' scenario evid4 ok
check "evidence not staged: the prompt is untouched" bash -c "test \"\$(cat '$bin/seen.prompt.1')\" = 'the prompt'"

echo
if [ "$fails" -eq 0 ]; then echo "all checks passed"; else echo "$fails check(s) FAILED"; exit 1; fi
