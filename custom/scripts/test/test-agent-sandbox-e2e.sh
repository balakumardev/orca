#!/usr/bin/env bash
# Test for the Playwright part of agent-sandbox.sh (install_e2e: `agent-sandbox.sh install-e2e`, and its place in `setup`'s sandbox.json): what is installed,
# where, the conf the wrapper reads, the shim on the agent's PATH, the warm-up of the Electron runtime, and every way it fails open (no Xvfb, no
# dependencies, a warm-up that fails). No privilege change (AGENT_SANDBOX_SUDO=none), every directory in a temp dir, stub pnpm / npx / xvfb-run.
# The root ownership itself is shown by the container test (test-agent-sandbox-linux.sh).
# Run: bash custom/scripts/test/test-agent-sandbox-e2e.sh   (needs git, jq, perl)
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
scripts="$(cd "$here/.." && pwd)"
for tool in jq perl; do command -v "$tool" >/dev/null 2>&1 || { echo "missing tool: $tool"; exit 2; }; done
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
unset GITHUB_OUTPUT GITHUB_STEP_SUMMARY
fails=0
ok() { printf 'ok   %s\n' "$1"; }
bad() { printf 'FAIL %s\n' "$1"; fails=$((fails + 1)); }
check() { local name="$1"; shift; if "$@" >/dev/null 2>&1; then ok "$name"; else bad "$name"; fi; }

stubs="$tmp/stubs"; mkdir -p "$stubs"
cat > "$stubs/xvfb-run" <<'S'
#!/usr/bin/env bash
echo "xvfb-run $*" >> "$CALLS"
[ "$1" != --auto-servernum ] || shift
case "${1-}" in --server-args=*) shift ;; esac
exec "$@"
S
chmod +x "$stubs/xvfb-run"

# world NAME: a fresh tools dir, sandbox dir (with a node_modules unless said otherwise) and output dir; the tools dir's bin holds the stub pnpm and npx
# (the agent's PATH starts there), so the warm-up and the wrapper's stages are the stubs.
world() {
  w="$tmp/$1"; rm -rf "${w:?}"; mkdir -p "$w/tools/bin" "$w/sb/repo/node_modules" "$w/out" "$w/sb/repo/tests/e2e"
  printf 'test\n' > "$w/sb/repo/tests/e2e/a.spec.ts"
  cat > "$w/tools/bin/pnpm" <<S
#!/usr/bin/env bash
echo "pnpm \$*" >> "$w/calls"
case "\$*" in "run ensure:electron-runtime") exit \$(cat "$w/warm-rc" 2>/dev/null || echo 0) ;; esac
exit 0
S
  cat > "$w/tools/bin/npx" <<S
#!/usr/bin/env bash
echo "npx \$*" >> "$w/calls"
case "\$1" in playwright) printf 'Running 1 test using 1 worker\n\n  1 passed (2.0s)\n' ;; esac
exit 0
S
  chmod +x "$w/tools/bin/pnpm" "$w/tools/bin/npx"
  : > "$w/calls"
}
install_e2e() { # extra env as arguments
  env AGENT_SANDBOX_SUDO=none AGENT_TOOLS_DIR="$w/tools" AGENT_SANDBOX_DIR="$w/sb" SYNC_OUT="$w/out" CALLS="$w/calls" "$@" \
    bash "$scripts/agent-sandbox.sh" install-e2e > "$w/install.json" 2> "$w/install.err"
}

echo "the installer"
world ok
PATH="$stubs:$PATH" install_e2e
check "it reports itself as installed, with the shim path and the warm-up result" jq -e --arg s "$w/tools/bin/agent-e2e" '.installed == true and .wrapper == $s and .warm == "ok"' "$w/install.json"
check "the script, its two libraries and the conf are in the tools dir" bash -c "test -x '$w/tools/e2e/agent-e2e.sh' && test -f '$w/tools/e2e/lib.sh' && test -f '$w/tools/e2e/gate-details.sh' && test -f '$w/tools/e2e/agent-e2e.conf'"
check "the conf names the sandbox user, the sandbox copy and the state dir" bash -c "grep -qx 'RUN_AS=$(id -un)' '$w/tools/e2e/agent-e2e.conf' && grep -qx 'REPO=$w/sb/repo' '$w/tools/e2e/agent-e2e.conf' && grep -qx 'STATE_DIR=$w/sb/stop-hook-state' '$w/tools/e2e/agent-e2e.conf'"
check "no staging file is left in the tools dir" bash -c "test ! -e '$w/tools/e2e/shim' && ls '$w/tools/e2e' | grep -vqx -e agent-e2e.sh -e lib.sh -e gate-details.sh -e agent-e2e.conf; test \$? = 1"
check "the Electron runtime was warmed up in the sandbox copy" grep -q '^pnpm run ensure:electron-runtime$' "$w/calls"
check "the state dir exists" test -d "$w/sb/stop-hook-state"
check "the shim on the agent's PATH answers a call without arguments with the usage (exit 2)" bash -c "'$w/tools/bin/agent-e2e' > /dev/null 2> '$w/shim.err'; test \$? = 2 && grep -q 'usage: agent-e2e' '$w/shim.err'"
check "the installed wrapper runs end to end through the shim, from another directory, and goes green" bash -c "cd / && PATH='$w/tools/bin:$stubs:$PATH' CALLS='$w/calls' '$w/tools/bin/agent-e2e' tests/e2e/a.spec.ts | head -n 1 | grep -q '^AGENT-E2E: GREEN. 1 passed'"
check "it worked on the sandbox copy named in the conf, not on the caller's directory" bash -c "test -d '$w/sb/stop-hook-state/e2e/run-1'"

echo "it fails open"
world nox
PATH="/usr/bin:/bin" install_e2e || true
if ! PATH="/usr/bin:/bin" command -v xvfb-run >/dev/null 2>&1; then
  check "no xvfb-run: not installed, with the reason, and nothing was put in the tools dir" bash -c "jq -e '.installed == false and (.why | test(\"xvfb-run is not installed\"))' '$w/install.json' && test ! -e '$w/tools/e2e' && test ! -e '$w/tools/bin/agent-e2e'"
else ok "no xvfb-run: skipped (this machine has xvfb-run in /usr/bin)"; fi
world nodeps; rm -rf "$w/sb/repo/node_modules"
PATH="$stubs:$PATH" install_e2e || true
check "no dependencies in the sandbox: not installed, with the reason" bash -c "jq -e '.installed == false and (.why | test(\"dependencies are not installed\"))' '$w/install.json' && test ! -e '$w/tools/e2e'"
world warmfail
echo 1 > "$w/warm-rc"
PATH="$stubs:$PATH" install_e2e
check "a warm-up that fails does not stop the install: installed, warm=failed" jq -e '.installed == true and .warm == "failed"' "$w/install.json"
world nowarm
PATH="$stubs:$PATH" install_e2e AGENT_SANDBOX_WARM_E2E=0
check "the warm-up can be switched off" bash -c "jq -e '.installed == true and .warm == \"skipped\"' '$w/install.json' && ! grep -q ensure:electron-runtime '$w/calls'"

echo
if [ "$fails" -eq 0 ]; then echo "all checks passed"; else echo "$fails check(s) FAILED"; exit 1; fi
