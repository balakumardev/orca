#!/usr/bin/env bash
# Test for format-our-files.sh and its place in sync-merge.sh finish, with a fake formatter (strips trailing spaces from the files it is
# given) so no node_modules, network or oxfmt is needed. Run: bash custom/scripts/test/test-format-our-files.sh   (needs git, jq)
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
scripts="$(cd "$here/.." && pwd)"
for tool in git jq; do command -v "$tool" >/dev/null 2>&1 || { echo "missing tool: $tool"; exit 2; }; done
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid

fails=0
ok() { printf 'ok   %s\n' "$1"; }
bad() { printf 'FAIL %s\n' "$1"; fails=$((fails + 1)); }
check() { local name="$1"; shift; if "$@" >/dev/null 2>&1; then ok "$name"; else bad "$name"; fi; }

# The fake formatter: `fake --write [--] FILE...` removes trailing spaces. It fails on a file that holds the word BROKEN (a parse
# error), after handling the others, the way the real one reports a file it cannot parse.
fake="$tmp/fake-oxfmt"
cat > "$fake" <<'FAKE'
#!/usr/bin/env bash
rc=0
for a in "$@"; do
  case "$a" in --write|--) continue ;; esac
  if grep -q BROKEN -- "$a"; then rc=2; continue; fi
  sed -E 's/ +$//' "$a" > "$a.tmp" && mv "$a.tmp" "$a"
done
exit $rc
FAKE
chmod +x "$fake"

work="$tmp/work"
mkdir -p "$work/src" "$work/custom/scripts" "$work/.github/workflows"
cd "$work"
git init -q -b main .
printf 'const a = 1   \n' > src/needs-format.ts
printf 'const b = 2\n' > src/already-formatted.ts
printf 'const c = 3  \n' > src/has-markers.ts
printf '<<<<<<< ours\nx  \n=======\ny\n>>>>>>> theirs\n' >> src/has-markers.ts
printf 'const d = 4  \nBROKEN\n' > src/unparsable.ts
printf 'const e = 5  \n' > src/also-needs-format.tsx
printf '# notes  \n' > src/readme-like.md
printf 'const f = 6  \n' > custom/scripts/scaffolding.mjs
printf 'name: x  \n' > .github/workflows/ci.yml
git add -A && git commit -q -m base
printf '%s\n' src/needs-format.ts src/already-formatted.ts src/has-markers.ts src/unparsable.ts src/also-needs-format.tsx src/readme-like.md \
  custom/scripts/scaffolding.mjs .github/workflows/ci.yml src/gone-upstream.ts > "$tmp/our-files.txt"

echo "format-our-files.sh"
out="$(OXFMT_BIN="$fake" bash "$scripts/format-our-files.sh" "$tmp/our-files.txt" 2>/dev/null)" || out="FAILED"
check "it lists the two files the formatter changed, in path order" test "$out" = "$(printf 'src/also-needs-format.tsx\nsrc/needs-format.ts')"
check "a file that needed it is formatted" test "$(cat src/needs-format.ts)" = "const a = 1"
check "a file that was fine is left alone and not listed" test "$(cat src/already-formatted.ts)" = "const b = 2"
check "a file with conflict markers is not touched" grep -q 'const c = 3  $' src/has-markers.ts
check "a file the formatter cannot parse does not stop the others" test "$(cat src/also-needs-format.tsx)" = "const e = 5"
check "the unparsable file is not listed" test -z "$(grep -x 'src/unparsable.ts' <<<"$out" || true)"
check "a markdown file is not touched" grep -q 'notes  $' src/readme-like.md
check "fork scaffolding is not touched" grep -q 'const f = 6  $' custom/scripts/scaffolding.mjs
check "upstream CI is not touched" grep -q 'name: x  $' .github/workflows/ci.yml
check "a path that no longer exists is skipped without an error" test "$out" != FAILED
out2="$(OXFMT_BIN="$fake" bash "$scripts/format-our-files.sh" "$tmp/our-files.txt" 2>/dev/null || echo FAILED)"
check "a second run changes nothing and lists nothing" test -z "$out2"
out3="$(OXFMT_BIN="" bash "$scripts/format-our-files.sh" "$tmp/our-files.txt" 2>/dev/null || echo FAILED)"
check "no formatter set: prints nothing, exits 0" test -z "$out3"
out4="$(OXFMT_BIN="$tmp/does-not-exist" bash "$scripts/format-our-files.sh" "$tmp/our-files.txt" 2>/dev/null || echo FAILED)"
check "a formatter path that does not exist: prints nothing, exits 0" test -z "$out4"

echo "install-oxfmt.sh"
so="$tmp/sync-out"; mkdir -p "$so"
out5="$(SYNC_OUT="$so" OXFMT_DIR="$tmp/ox" bash "$scripts/install-oxfmt.sh" 2>/dev/null || echo FAILED)"
check "no recorded version: no output, exit 0, nothing installed" bash -c "test -z '$out5' && test ! -e '$tmp/ox/node_modules'"
printf '0.74.0; touch %s/pwned\n' "$tmp" > "$so/oxfmt-version.txt"
out6="$(SYNC_OUT="$so" OXFMT_DIR="$tmp/ox" bash "$scripts/install-oxfmt.sh" 2>/dev/null || echo FAILED)"
check "an odd version text is refused, never run as a command" bash -c "test -z '$out6' && test ! -e '$tmp/pwned'"

# A stub npm that refuses the way npm 12 does when the user config and the global config are the SAME path (`/dev/null` for both was the
# earlier setting: the formatter never installed in PRs #117 to #119), and otherwise installs a fake oxfmt and records what it was given.
stubnpm="$tmp/stub-npm"; mkdir -p "$stubnpm"
cat > "$stubnpm/npm" <<'NPM'
#!/usr/bin/env bash
d="$(dirname "$0")" # the install runs under env -i, so the stub finds its log next to itself
printf '%s\n' "$*" > "$d/npm-stub.args"
printf 'user=%s\nglobal=%s\nhome=%s\n' "${npm_config_userconfig:-}" "${npm_config_globalconfig:-}" "${HOME:-}" > "$d/npm-stub.env"
if [ "${npm_config_userconfig:-}" = "${npm_config_globalconfig:-}" ]; then
  printf 'npm error double-loading config "%s" as "global", previously loaded as "user"\n' "${npm_config_userconfig:-}" >&2
  exit 1
fi
[ -f "${npm_config_userconfig:-}" ] && [ ! -s "${npm_config_userconfig:-}" ] || { echo "the user config must be an empty file" >&2; exit 1; }
[ -f "${npm_config_globalconfig:-}" ] && [ ! -s "${npm_config_globalconfig:-}" ] || { echo "the global config must be an empty file" >&2; exit 1; }
mkdir -p node_modules/.bin
printf '#!/bin/sh\necho 0.0.0\n' > node_modules/.bin/oxfmt
chmod +x node_modules/.bin/oxfmt
NPM
chmod +x "$stubnpm/npm"
printf '0.74.0\n' > "$so/oxfmt-version.txt"
out7="$(PATH="$stubnpm:$PATH" SYNC_OUT="$so" OXFMT_DIR="$tmp/ox2" bash "$scripts/install-oxfmt.sh" 2>/dev/null || echo FAILED)"
check "npm gets two different empty config files and the formatter installs" bash -c "test '$out7' = 'OUTPUT bin=$tmp/ox2/node_modules/.bin/oxfmt'"
check "both config files live inside the fresh HOME of the install" bash -c "grep -qx 'user=$tmp/ox2/home/npmrc-user' '$stubnpm/npm-stub.env' && grep -qx 'global=$tmp/ox2/home/npmrc-global' '$stubnpm/npm-stub.env' && grep -qx 'home=$tmp/ox2/home' '$stubnpm/npm-stub.env'"
check "the install is pinned, scriptless and from the public registry" bash -c "grep -q -- '--ignore-scripts' '$stubnpm/npm-stub.args' && grep -q 'oxfmt@0.74.0' '$stubnpm/npm-stub.args' && grep -q -- '--registry https://registry.npmjs.org/' '$stubnpm/npm-stub.args'"
# The control: the old setting (one path for both) makes the same stub fail, so the check above would notice a revert.
mkdir -p "$tmp/ox3"
oldrc=0
( cd "$tmp/ox3" && printf '{"private":true}\n' > package.json && env -i PATH="$stubnpm:$PATH" HOME="$tmp/ox3" npm_config_userconfig=/dev/null npm_config_globalconfig=/dev/null npm install oxfmt@0.74.0 ) >/dev/null 2>&1 || oldrc=$?
check "control: the stub refuses /dev/null for both configs, like npm 12" test "$oldrc" != 0

echo
if [ "$fails" -eq 0 ]; then echo "all checks passed"; else echo "$fails check(s) FAILED"; exit 1; fi
