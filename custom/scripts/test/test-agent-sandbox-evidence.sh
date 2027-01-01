#!/usr/bin/env bash
# Test for the evidence staging of agent-sandbox.sh (stage_evidence, `agent-sandbox.sh stage-evidence`, and its place in `setup`'s sandbox.json): the previous
# round's FULL check logs (gates-N-static, gates-N-e2e artifacts) and the failure evidence of its Playwright specs (e2e-results-N artifact) are copied
# into $AGENT_TOOLS_DIR/evidence, outside the sandbox copy, so the model can read what the 28000 byte excerpt cuts.
# Covers: present (layout, index, what is kept and what is not), missing and empty input, oversized input (the tail of a long log, the total cap, the
# file cap, no PNG), hostile input (links, odd names, secret shapes), and that `collect` can never copy it back. No privilege change
# (AGENT_SANDBOX_SUDO=none), every directory in a temp dir. Run: bash custom/scripts/test/test-agent-sandbox-evidence.sh   (needs jq, perl)
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
scripts="$(cd "$here/.." && pwd)"
for tool in jq perl; do command -v "$tool" >/dev/null 2>&1 || { echo "missing tool: $tool"; exit 2; }; done
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
unset GITHUB_OUTPUT GITHUB_STEP_SUMMARY PREV_GATES PREV_E2E_RESULTS
fails=0
ok() { printf 'ok   %s\n' "$1"; }
bad() { printf 'FAIL %s\n' "$1"; fails=$((fails + 1)); }
check() { local name="$1"; shift; if "$@" >/dev/null 2>&1; then ok "$name"; else bad "$name"; fi; }

# stage NAME [ENV=VALUE...]: run the staging with $tmp/NAME.{gates,e2e} as the downloaded artifacts; the evidence lands in $tmp/NAME.tools/evidence, the object in $tmp/NAME.json
stage() {
  local name="$1"; shift
  mkdir -p "$tmp/$name.tools" "$tmp/$name.sb"
  env AGENT_SANDBOX_SUDO=none AGENT_TOOLS_DIR="$tmp/$name.tools" AGENT_SANDBOX_DIR="$tmp/$name.sb" SYNC_OUT="$tmp/$name.out" \
    PREV_GATES="$tmp/$name.gates" PREV_E2E_RESULTS="$tmp/$name.e2e" "$@" \
    bash "$scripts/agent-sandbox.sh" stage-evidence > "$tmp/$name.json" 2> "$tmp/$name.err"
}
# fixture NAME: a plausible pair of downloaded artifacts
fixture() {
  local n="$1"
  mkdir -p "$tmp/$n.gates/gates-1-static/logs" "$tmp/$n.gates/gates-1-e2e/logs" "$tmp/$n.gates/round-1" "$tmp/$n.e2e/worktree-jump-palette-new--4f4ae-electron-headless" "$tmp/$n.e2e/other-test-electron-headless"
  printf '{"schema":1,"gates":[{"id":"unit","status":"fail"}]}\n' > "$tmp/$n.gates/gates-1-static/gates.json"
  printf '| gate | status |\n| unit | FAIL |\n' > "$tmp/$n.gates/gates-1-static/summary.md"
  seq 1 50 | sed 's/^/unit line /' > "$tmp/$n.gates/gates-1-static/logs/unit.log"
  printf 'FAIL src/x.test.ts\n' > "$tmp/$n.gates/gates-1-static/logs/unit.details.txt"
  printf 'npm install output that is not kept\n' > "$tmp/$n.gates/gates-1-static/logs/notes.md"
  printf '{"schema":1,"gates":[{"id":"e2e","status":"fail"}]}\n' > "$tmp/$n.gates/gates-1-e2e/gates.json"
  seq 1 80 | sed 's/^/e2e line /' > "$tmp/$n.gates/gates-1-e2e/logs/e2e.log"
  printf 'merge.bundle is not evidence\n' > "$tmp/$n.gates/round-1/merge.bundle"
  printf -- '- page snapshot\n' > "$tmp/$n.e2e/worktree-jump-palette-new--4f4ae-electron-headless/error-context.md"
  printf '\x89PNG\r\n\x1a\nfake' > "$tmp/$n.e2e/worktree-jump-palette-new--4f4ae-electron-headless/test-failed-1.png"
  printf 'video bytes' > "$tmp/$n.e2e/worktree-jump-palette-new--4f4ae-electron-headless/video.webm"
  printf 'trace' > "$tmp/$n.e2e/worktree-jump-palette-new--4f4ae-electron-headless/trace.zip"
  printf 'seeded repo file\n' > "$tmp/$n.e2e/other-test-electron-headless/README.md"
}

echo "present: the logs, the summaries and the failure evidence, nothing else"
fixture ok
stage ok
ev="$tmp/ok.tools/evidence"
check "the object says staged, with the directory, the file count and the byte count" jq -e --arg d "$ev" '.staged == true and .dir == $d and .files == 7 and .bytes > 100 and .cut == false' "$tmp/ok.json"
check "each check artifact keeps gates.json, summary.md and its logs under its own name" bash -c "cd '$ev' && test -f gates/gates-1-static/gates.json && test -f gates/gates-1-static/summary.md && test -f gates/gates-1-static/logs/unit.log && test -f gates/gates-1-static/logs/unit.details.txt && test -f gates/gates-1-e2e/logs/e2e.log && test -f gates/gates-1-e2e/gates.json"
check "a short log is complete" test "$(wc -l < "$ev/gates/gates-1-static/logs/unit.log" | tr -d ' ')" = 50
check "the page snapshot of the failed test is kept and its screenshot is not" bash -c "cd '$ev/e2e-results/worktree-jump-palette-new--4f4ae-electron-headless' && test -f error-context.md && test ! -e test-failed-1.png"
check "videos, traces, seeded repo files, the candidate and other notes are not kept" bash -c "cd '$ev' && ! find . -name '*.webm' -o -name '*.zip' -o -name merge.bundle -o -name notes.md -o -name README.md | grep -q ."
check "INDEX.txt lists every staged file with its size, and itself is not in it" bash -c "cd '$ev' && test \"\$(grep -c . INDEX.txt)\" = 8 && grep -q '^50[0-9]* gates/gates-1-static/logs/unit.log\$' INDEX.txt || grep -q ' gates/gates-1-static/logs/unit.log\$' INDEX.txt"
check "the evidence is outside the sandbox copy and the sandbox directory, so collect cannot reach it" bash -c "case '$ev' in '$tmp/ok.sb'/*) exit 1 ;; esac; test ! -e '$tmp/ok.sb/repo'"
check "every kept file is readable by everyone and writable only by the owner" bash -c "! find '$ev' -type f \\( -perm -020 -o -perm -002 -o ! -perm -400 \\) | grep -q ."

echo "the list of editable files (it must outlive a compaction of the model's context)"
fixture listed; mkdir -p "$tmp/listed.out"; printf -- '- src/a.ts (owned by a customization)\n' > "$tmp/listed.out/files-you-may-edit.txt"
stage listed
check "it is staged next to the logs, unchanged" bash -c "jq -e '.staged == true and .files == 8' '$tmp/listed.json' && cmp '$tmp/listed.out/files-you-may-edit.txt' '$tmp/listed.tools/evidence/files-you-may-edit.txt'"
mkdir -p "$tmp/onlylist.out"; printf -- '- src/a.ts\n' > "$tmp/onlylist.out/files-you-may-edit.txt"
rc=0; stage onlylist PREV_GATES="" PREV_E2E_RESULTS="" || rc=$?
check "a first round has no previous check results and still gets the list" bash -c "test $rc = 0 && jq -e '.staged == true and .files == 1' '$tmp/onlylist.json' && test -f '$tmp/onlylist.tools/evidence/files-you-may-edit.txt'"

echo "missing or empty input: no evidence, no failure"
rc=0; stage none PREV_GATES="" PREV_E2E_RESULTS="" || rc=$?
check "nothing downloaded: staged false with a reason, exit 0, nothing created" bash -c "test $rc = 0 && jq -e '.staged == false and (.why | test(\"no previous check results\"))' '$tmp/none.json' && test ! -e '$tmp/none.tools/evidence'"
mkdir -p "$tmp/empty.gates" "$tmp/empty.e2e"
stage empty
check "downloaded directories with nothing to keep: staged false" bash -c "jq -e '.staged == false and (.why | test(\"held no log\"))' '$tmp/empty.json' && test ! -e '$tmp/empty.tools/evidence'"
fixture onlygates; rm -rf "$tmp/onlygates.e2e"
stage onlygates
check "only the check artifacts (no e2e-results artifact: nothing failed, or it was not uploaded): the logs are staged" bash -c "jq -e '.staged == true' '$tmp/onlygates.json' && test -f '$tmp/onlygates.tools/evidence/gates/gates-1-static/logs/unit.log' && test ! -d '$tmp/onlygates.tools/evidence/e2e-results'"
fixture onlye2e; rm -rf "$tmp/onlye2e.gates"
stage onlye2e
check "only the e2e results: the page snapshots are staged" bash -c "jq -e '.staged == true' '$tmp/onlye2e.json' && test -f '$tmp/onlye2e.tools/evidence/e2e-results/worktree-jump-palette-new--4f4ae-electron-headless/error-context.md'"

echo "oversized input"
fixture big
seq 1 200000 | sed 's/^/a long line of a test log that goes on and on /' > "$tmp/big.gates/gates-1-e2e/logs/e2e.log"
big_bytes="$(wc -c < "$tmp/big.gates/gates-1-e2e/logs/e2e.log" | tr -d ' ')"
stage big AGENT_EVIDENCE_LOG_BYTES=50000
check "fixture: the log is far over the per-log cap" test "$big_bytes" -gt 5000000
check "a long log keeps its END, behind a line that says how much was cut" bash -c "f='$tmp/big.tools/evidence/gates/gates-1-e2e/logs/e2e.log'; test \"\$(wc -c < \$f)\" -le 50200 && head -n 1 \$f | grep -q 'the first [0-9]* bytes of this log were cut; this is its end' && tail -n 1 \$f | grep -q 'a long line of a test log that goes on and on 200000\$'"
check "the first line after the marker is a whole line" bash -c "sed -n 2p '$tmp/big.tools/evidence/gates/gates-1-e2e/logs/e2e.log' | grep -q '^a long line of a test log'"
check "the log is not marked cut as a whole (a tail cut of one log is its own marker)" jq -e '.staged == true' "$tmp/big.json"
fixture total
for i in 1 2 3 4 5 6; do seq 1 20000 | sed "s/^/log $i line /" > "$tmp/total.gates/gates-1-static/logs/extra$i.log"; done
stage total AGENT_EVIDENCE_MAX_BYTES=400000
check "the total cap holds: the sum of what is staged is under it, and the object says some files were left out" bash -c "jq -e '.cut == true and .bytes <= 400000' '$tmp/total.json' && test \"\$(find '$tmp/total.tools/evidence' -type f ! -name INDEX.txt -exec cat {} + | wc -c | tr -d ' ')\" -le 400000"
fixture many
for i in $(seq 1 450); do printf 'x\n' > "$tmp/many.gates/gates-1-static/logs/f$i.log"; done
stage many
check "at most 400 files" bash -c "jq -e '.files <= 400 and .cut == true' '$tmp/many.json'"
fixture pngs
for i in $(seq 1 40); do d="$tmp/pngs.e2e/t$i-electron-headless"; mkdir -p "$d"; printf '\x89PNG fake %s' "$i" > "$d/test-failed-1.png"; printf 'snapshot %s\n' "$i" > "$d/error-context.md"; done
stage pngs
check "no screenshot is ever staged, whatever its size or number" bash -c "test \"\$(find '$tmp/pngs.tools/evidence' -name '*.png' | wc -l | tr -d ' ')\" -eq 0 && test \"\$(find '$tmp/pngs.tools/evidence/e2e-results' -name error-context.md | wc -l | tr -d ' ')\" -ge 40"

echo "hostile input: data from a CI job"
fixture hostile
ln -s /etc/passwd "$tmp/hostile.gates/gates-1-static/logs/passwd.log"
ln -s "$tmp/hostile.gates/gates-1-static" "$tmp/hostile.gates/gates-9-static"
mkdir -p "$tmp/hostile.e2e/out" && ln -s /etc "$tmp/hostile.e2e/out/etc"
printf 'odd name\n' > "$tmp/hostile.gates/gates-1-static/logs/has space.log"
printf 'odd name\n' > "$tmp/hostile.gates/gates-1-static/logs/semi;colon.log"
printf 'x\n' > "$tmp/hostile.gates/gates-1-static/logs/-rf.log"
mkfifo "$tmp/hostile.gates/gates-1-static/logs/fifo.log"
stage hostile
check "links, a fifo and names with odd characters are left out" bash -c "cd '$tmp/hostile.tools/evidence' && ! find . -name passwd.log -o -name 'has space.log' -o -name 'semi;colon.log' -o -name '-rf.log' -o -name fifo.log -o -path './gates/gates-9-static*' | grep -q . && ! grep -rq 'root:' . "
check "the good files of the same artifact are still staged" test -f "$tmp/hostile.tools/evidence/gates/gates-1-static/logs/unit.log"
fixture secrets
cat > "$tmp/secrets.gates/gates-1-static/logs/unit.log" <<'LOG'
plain line one
Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789
token ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD in a line
export GITHUB_TOKEN=ghs_abcdefghijklmnopqrstuvwxyz0123456789ABCD
api_key: "AbCdEfGh1234567890ZyXwVu"
password=hunter2hunter2hunter2
aws AKIAABCDEFGHIJKLMNOP key
-----BEGIN RSA PRIVATE KEY-----
MIIEowIBAAKCAQEA1234567890
more key bytes
-----END RSA PRIVATE KEY-----
sk-abcdefghijklmnopqrstuvwxyz0123456789
a normal line: token expired after 5 minutes
last line
LOG
stage secrets
sec="$tmp/secrets.tools/evidence/gates/gates-1-static/logs/unit.log"
check "no token shape, bearer value, api key, aws key or private key survives" bash -c "! grep -q -E 'ghp_|ghs_|abcdefghijklmnopqrstuvwxyz0123|AbCdEfGh1234|hunter2|AKIAABCDEFGH|MIIEowIBAAKC|more key bytes|BEGIN RSA|sk-abcdef' '$sec'"
check "the lines around them are kept, and an ordinary line that only mentions a token is not touched" bash -c "grep -q '^plain line one\$' '$sec' && grep -q '^last line\$' '$sec' && grep -q '^a normal line: token expired after 5 minutes\$' '$sec' && grep -q 'redacted' '$sec'"

echo "it fails open"
fixture unsafe
rc=0
env AGENT_SANDBOX_SUDO=none AGENT_TOOLS_DIR="$tmp/un safe" AGENT_SANDBOX_DIR="$tmp/unsafe.sb" SYNC_OUT="$tmp/unsafe.out" PREV_GATES="$tmp/unsafe.gates" PREV_E2E_RESULTS="$tmp/unsafe.e2e" \
  bash "$scripts/agent-sandbox.sh" stage-evidence > "$tmp/unsafe.json" 2> "$tmp/unsafe.err" || rc=$?
check "an unsafe path for the evidence directory: not staged, exit 0, a reason" bash -c "test $rc = 0 && jq -e '.staged == false and (.why | test(\"unsafe\"))' '$tmp/unsafe.json'"

echo
if [ "$fails" -eq 0 ]; then echo "all checks passed"; else echo "$fails check(s) FAILED"; exit 1; fi
