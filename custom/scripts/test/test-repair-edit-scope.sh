#!/usr/bin/env bash
# Test: what a repair round of the upstream sync may edit (lib.sh: allowed_edit_tsv, REPAIR_EDIT_DENY_PATTERNS, release_editable_files,
# repair_edit_denied_path, repair_new_file_path_ok), with real tiny git repos. The two readers of the list (sync-merge.sh finish, the stop check) are
# covered by test-agent-round-modes.sh and test-agent-stop-check.sh; this one pins the list itself.
# Run: bash custom/scripts/test/test-repair-edit-scope.sh      (needs git, jq, awk; no network)
#
# Why the broad scope exists: the sync of v1.4.284 stayed a red draft because its repair round found the cause in an upstream file no customization
# owns (lazy-rpc-method-groups.ts) and finish reset the fix. A repair round may now edit every regular file of the new release that is not on the deny
# list, and add files under src/. The deny list keeps the dependency surface, the gates and the tests, generated files and fork infrastructure out.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
scripts="${SCRIPTS_DIR:-$(cd "$here/.." && pwd)}"
for tool in git jq awk; do command -v "$tool" >/dev/null 2>&1 || { echo "missing tool: $tool"; exit 2; }; done
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid
fails=0
ok() { printf 'ok   %s\n' "$1"; }
bad() { printf 'FAIL %s\n' "$1"; fails=$((fails + 1)); }
check() { local name="$1"; shift; if "$@" >/dev/null 2>&1; then ok "$name"; else bad "$name"; fi; }
TAB="$(printf '\t')"

# shellcheck source=../lib.sh
. "$scripts/lib.sh"

# ---- 1. the tree of the task: only src/a.ts is offered -------------------------------------------------------------------------------
up="$tmp/up"
git init -q -b main "$up"
(
  cd "$up"
  mkdir -p src config .github/workflows custom
  echo 'a' > src/a.ts; echo 't' > src/a.test.ts; echo '{}' > package.json; echo 'x' > config/x.mjs; echo 'ci' > .github/workflows/ci.yml
  echo 'lock' > pnpm-lock.yaml; echo 'g' > src/x.generated.ts; echo 'sh' > custom/x.sh
  git add -f -A && git commit -q -m release
)
sha="$(git -C "$up" rev-parse HEAD)"
facts="$tmp/facts.json"; out="$tmp/out"; mkdir -p "$out"
jq -n '{conflicts: []}' > "$facts"
export SYNC_OUT="$out"
: > "$out/our-files.txt"
tsv() { (cd "$up" && allowed_edit_tsv "$facts" "$1" "$sha" 2>/dev/null) | tr '\t\n' ': '; }

echo "repair mode: a file of the release that nobody owns is editable, everything on the deny list is not"
check "src/a.ts is the only editable file (not the test, package.json, config/, CI, the lockfile, a generated file, custom/)" test "$(tsv 1)" = "release:src/a.ts "
echo "resolve mode: unchanged, nothing but the conflicted files"
check "a resolve round with no conflict has an empty list" test -z "$(tsv '')"
jq -n '{conflicts: [{path: "src/a.test.ts", kind: "content", resolution: "agent"}, {path: "src/done.ts", kind: "content", resolution: "scripted"}]}' > "$facts"
check "a resolve round has exactly its pending conflicted files" test "$(tsv '')" = "content:src/a.test.ts "

echo "a denied path stays editable when a conflict, a customization commit or the hunk-survival gate names it, with that kind"
printf '%s\n' package.json src/a.ts custom/x.sh .github/workflows/ci.yml CLAUDE.md > "$out/our-files.txt"
printf '%s\n' config/x.mjs custom/x.sh .github/workflows/ci.yml ../outside.ts src/not-in-release.ts > "$out/extra-edit-files.txt"
check "conflicted test (content), owned package.json and src/a.ts, moved config/x.mjs; no fork file, no upstream CI, no forged path; kinds kept, sorted by path" \
  test "$(tsv 1)" = "moved:config/x.mjs owned:package.json content:src/a.test.ts owned:src/a.ts "
rm -f "$out/extra-edit-files.txt"; : > "$out/our-files.txt"

echo "a test that failed in the previous gate is editable, as kind failing-test; nothing else in that list is"
jq -n '{conflicts: []}' > "$facts"
printf '%s\n' src/a.test.ts package.json src/a.ts ../x.test.ts src/gone.test.ts > "$out/failing-tests.txt"
check "only the existing test file is added" test "$(tsv 1)" = "failing-test:src/a.test.ts release:src/a.ts "
rm -f "$out/failing-tests.txt"

# ---- 2. what a release tree can hold -----------------------------------------------------------------------------------------------
echo "release_editable_files: regular files only, paths git quotes are left out"
rt="$tmp/rt"
git init -q -b main "$rt"
(
  cd "$rt"
  mkdir -p src/sub mobile/src mobile/pkg src/__mocks__ .claude/skills/fork-x .claude/skills/other docs/site/content/docs
  echo 1 > src/a.ts; echo 1 > src/sub/c.ts; echo 1 > "src/a b.ts"; echo 1 > "src/é.ts"; echo 1 > src/foo.d.ts; echo 1 > mobile/src/m.ts
  echo 1 > mobile/pkg/package.json; echo 1 > src/__mocks__/m.ts; echo 1 > src/notes.md; echo 1 > src/.hidden.ts; echo 1 > README.md; echo 1 > CLAUDE.md
  echo 1 > .claude/skills/fork-x/SKILL.md; echo 1 > .claude/skills/other/SKILL.md; echo 1 > docs/a.md; echo 1 > docs/site/content/docs/settings.mdx; echo 1 > docs/site/a.mdx; echo 1 > src/run.sh
  echo 1 > src/real.ts; chmod +x src/real.ts
  ln -s a.ts src/link.ts
  tabname="src/t$(printf '\t')ab.ts"; echo 1 > "$tabname"
  git add -f -A
  git update-index --add --cacheinfo "160000,1111111111111111111111111111111111111111,src/submodule"
  git commit -q -m release
)
rsha="$(git -C "$rt" rev-parse HEAD)"
got="$(cd "$rt" && release_editable_files "$rsha" | LC_ALL=C sort)"
want="$(printf '%s\n' docs/site/content/docs/settings.mdx mobile/src/m.ts 'src/a b.ts' src/a.ts src/foo.d.ts src/real.ts src/sub/c.ts 'src/é.ts' | LC_ALL=C sort)"
check "offered: plain, spaced, non-ASCII, executable and nested files, and a release d.ts (editing one is fine, adding one is not)" test "$got" = "$want"
check "not offered: a symlink, a submodule, a name with a tab (git quotes it), a dot file, a mock, a shell script, a nested package.json, README.md, fork files" \
  test -z "$(printf '%s\n' "$got" | grep -E 'link[.]ts|submodule|t.ab[.]ts|hidden|__mocks__|run[.]sh|package[.]json|^README|CLAUDE|[.]claude' || true)"

# ---- 3. one list, two readers ---------------------------------------------------------------------------------------------------
echo "the case matcher and the regular expression agree"
sample=(
  src/main/a.ts src/renderer/src/x.tsx mobile/src/m.ts src/main/runtime/rpc/methods/lazy-rpc-method-groups.ts
  package.json mobile/package.json pnpm-lock.yaml mobile/pnpm-lock.yaml cloud/pnpm-workspace.yaml patches/x.patch mobile/patches/x.patch node_modules/a/b.js mobile/node_modules/a/b.js
  .npmrc .pnpmfile.cjs .env .env.local src/.env tsconfig.json mobile/tsconfig.json src/tsconfig.web.json electron.vite.config.ts mobile/metro.config.js vite.web.config.ts
  native/win/Cargo.toml native/win/Cargo.lock mobile/android/build.gradle mobile/Gemfile src/x/build.rs binding.gyp scripts/x.sh src/x/run.sh Casks/orca.rb resources/entitlements.plist resources/skills/a.md
  config/vitest.config.ts config/scripts/x/y.mjs tests/e2e/a.spec.ts tests/playwright.config.ts mobile/tests/a.ts src/test/a.ts src/testing/a.ts src/test-utils.ts src/a.test.ts src/a.test.tsx src/a.spec.ts
  src/a.test-fixture.ts src/a.test-support.ts src/test-support/x.ts src/fixtures/x.json src/__fixtures__/x.json src/__mocks__/x.ts src/__snapshots__/a.snap src/a.snap src/a.fixture.tsx
  src/a-test-harness.ts src/mock-server.ts src/x_test.py src/vitest.setup.ts mobile/vitest.setup.ts src/check-ratchet.ts mobile/tests-typecheck-baseline.txt mobile/scripts/check.mjs
  src/a.generated.ts src/generated/x.ts src/a.gen.ts src/cli/skills/bundled-skill-guides.ts skills/x/SKILL.md skill-guides/x.md skill-stubs/x.md
  AGENTS.md src/AGENTS.md src/CLAUDE.md CLAUDE.md CUSTOM.md README.md LICENSE orca.yaml opencode.json components.json .mcp.json .husky/pre-commit .gitignore src/.gitignore .oxlintrc.json mobile/.oxlintrc.json
  .github/workflows/ci.yml .github/workflows/custom-gates.yml .github/dependabot.yml .github/pull_request_template.md .claude/skills/fork-x/SKILL.md .claude/skills/other/SKILL.md .claude/settings.json
  custom/BASE custom/scripts/lib.sh
  mobile/app/about.tsx mobile/locales/en.json mobile/rpc-foundation/live-probe/p.mts mobile/rpc-foundation/pilot-scenarios.json mobile/rpc-foundation/goldens/g.json mobile/src/i18n/en.json
  src/renderer/src/i18n/locales/en.json src/shared/bot-mascots/a.svg src/renderer/index.html src/cli/bot-automation-eval/x.eval.ts
  cloud/apps/relay/Dockerfile cloud/apps/relay/src/a.ts cloud/security/x.trivyignore.yaml .github/x.yml src/x.yaml docs/a.md docs/site/a.mdx examples/plugins/p.json README.md
  native/computer-use-macos/Package.swift native/computer-use-linux/runtime.py native/win/src/lib.rs mobile/modules/m/android/src/main/AndroidManifest.xml mobile/modules/m/ios/M.swift
  mobile/plugins/android-release-signing.js mobile/app.json mobile/eas.json mobile/google-services.json mobile/fastlane/Fastfile mobile/fastlane/x.rb mobile/assets/icon.png
  resources/entitlements.mac.plist src/x.entitlements src/a.png src/b.woff2 src/c.pdf src/d.sql src/e.kt src/f.c src/g.h src/h.xml src/i.mjs
)
sdir="$tmp/sample"; git init -q -b main "$sdir"
(
  cd "$sdir"
  for p in "${sample[@]}"; do mkdir -p "$(dirname "$p")"; echo "$p" > "$p"; done
  git add -f -A && git commit -q -m sample
)
via_regex="$(cd "$sdir" && release_editable_files "$(git rev-parse HEAD)" | LC_ALL=C sort)"
via_case=""
for p in "${sample[@]}"; do if ! repair_edit_denied_path "$p"; then via_case="$via_case$p"$'\n'; fi; done
via_case="$(printf '%s' "$via_case" | LC_ALL=C sort)"
check "on $((${#sample[@]})) sample paths both give the same answer" test "$via_regex" = "$via_case"
check "and the answer is the one wanted (pinned: a change of the list must change this line on purpose)" \
  test "$(printf '%s\n' "$via_case" | tr '\n' ' ')" = "mobile/app/about.tsx mobile/locales/en.json mobile/src/i18n/en.json mobile/src/m.ts src/i.mjs src/main/a.ts src/main/runtime/rpc/methods/lazy-rpc-method-groups.ts src/renderer/index.html src/renderer/src/i18n/locales/en.json src/renderer/src/x.tsx src/shared/bot-mascots/a.svg "

# The paths of stdin (one per line) the case matcher does not deny. A name git has to quote (a tab, a quote, a backslash) starts with a double quote
# in the listing; the regex route leaves those out, so does this one.
case_route() {
  local p
  while IFS= read -r p; do
    if [[ "$p" == \"* ]]; then continue; fi
    if ! repair_edit_denied_path "$p"; then printf '%s\n' "$p"; fi
  done
}

# Every path git knows in the checkout this test runs in (about 36000 files in the real repository), through both readers.
repo_root="$(cd "$scripts/../.." && pwd)"
if git -C "$repo_root" rev-parse --verify -q HEAD >/dev/null 2>&1; then
  head_sha="$(git -C "$repo_root" rev-parse HEAD)"
  t0="$(date +%s)"
  big="$(cd "$repo_root" && release_editable_files "$head_sha" | LC_ALL=C sort)"
  t1="$(date +%s)"
  all="$(git -C "$repo_root" -c core.quotePath=false ls-tree -r --full-tree --name-only "$head_sha" | LC_ALL=C sort)"
  n_all="$(printf '%s\n' "$all" | wc -l | tr -d ' ')"
  n_big="$(printf '%s\n' "$big" | wc -l | tr -d ' ')"
  printf 'info the editable list of %s paths has %s entries and took %ss to build\n' "$n_all" "$n_big" "$((t1 - t0))"
  by_case="$(case_route <<<"$all" | LC_ALL=C sort)"
  # symlinks and submodules are the only entries the regex route drops for another reason: take them out of the case route the same way
  special="$(git -C "$repo_root" ls-tree -r --full-tree "$head_sha" | awk -F'\t' '{ split($1, m, " ") } m[1] != "100644" && m[1] != "100755" { print $2 }' | LC_ALL=C sort)"
  by_case="$(LC_ALL=C comm -23 <(printf '%s\n' "$by_case") <(printf '%s\n' "$special"))"
  check "on every path of this checkout the case matcher and the regular expression agree" test "$big" = "$by_case"
  check "a release is mostly editable (the list is not empty and not everything)" test "$n_big" -gt 1000 -a "$n_big" -lt "$n_all"
  check "building the list for the whole tree takes seconds, not minutes" test "$((t1 - t0))" -lt 20
else
  echo "skip: not a git checkout, the whole-tree comparison needs one"
fi

# ---- 4. new files -----------------------------------------------------------------------------------------------------------------
echo "repair_new_file_path_ok: a plain path under src/ that is not denied and not a type declaration"
yes_paths=(src/new.ts src/dir/new.tsx src/main/x/y.mjs "src/with space.ts" src/data.json)
no_paths=(new.ts docs/n.md mobile/src/n.ts config/n.mjs tests/n.ts src/n.test.ts src/n.spec.ts src/__mocks__/n.ts src/fixtures/n.ts src/.hidden.ts src/dir/.hidden/n.ts src/types.d.ts src/types.d.mts src/types.d.cts
  src/n.generated.ts src/run.sh src/x.config.ts package.json src/package.json src/a//b.ts src/a/../b.ts src/a/./b.ts src/dir/ src/ ./src/n.ts /src/n.ts custom/n.ts .github/n.ts src/n.snap src/test-utils.ts)
for p in "${yes_paths[@]}"; do check "may be added: $p" repair_new_file_path_ok "$p"; done
for p in "${no_paths[@]}"; do if repair_new_file_path_ok "$p"; then bad "must not be added: $p"; else ok "must not be added: $p"; fi; done
nl=$'src/a\nb.ts'; if repair_new_file_path_ok "$nl"; then bad "a newline in the path"; else ok "a newline in the path is refused"; fi
tb="src/a${TAB}b.ts"; if repair_new_file_path_ok "$tb"; then bad "a tab in the path"; else ok "a tab in the path is refused"; fi

echo "repair_new_file_keepable: a small regular file, not a symlink, not under one"
kd="$tmp/keep"; mkdir -p "$kd/src/dir" "$kd/elsewhere"
(
  cd "$kd"
  echo 1 > src/ok.ts; ln -s ok.ts src/link.ts; ln -s ../elsewhere src/linkdir; echo 1 > elsewhere/in.ts
  head -c $((REPAIR_NEW_FILE_MAX_BYTES + 1)) /dev/zero | tr '\0' x > src/big.ts
  mkdir -p src/emptydir
  keepable() { if repair_new_file_keepable "$1"; then echo yes; else echo no; fi; }
  [ "$(keepable src/ok.ts)" = yes ] || echo "ok.ts"
  [ "$(keepable src/link.ts)" = no ] || echo "link.ts"
  [ "$(keepable src/linkdir/in.ts)" = no ] || echo "linkdir"
  [ "$(keepable src/big.ts)" = no ] || echo "big.ts"
  [ "$(keepable src/emptydir)" = no ] || echo "dir"
  [ "$(keepable src/missing.ts)" = no ] || echo "missing"
) > "$tmp/keepable.out" 2>&1 || true
check "a regular file is kept; a symlink, a file below a symlinked directory, one over 1 MiB, a directory and a missing file are not" test ! -s "$tmp/keepable.out"

# ---- 5. the helper that builds the regular expression ------------------------------------------------------------------------------------
echo "glob_alternation"
check "it turns globs into one anchored regex (. and + are literal, * is anything)" test "$(printf '%s\n' 'a.b*' '*/c+d' | glob_alternation)" = '^(a\.b.*|.*/c\+d)$'
rc=0; printf '%s\n' 'ok*' 'bad|pattern' | glob_alternation > /dev/null 2>&1 || rc=$?
check "a pattern with a character it cannot translate stops the build" test "$rc" = 1
rc=0; printf '%s\n' 'sp ace' | glob_alternation > /dev/null 2>&1 || rc=$?
check "...also a space" test "$rc" = 1
check "every pattern of the two lists is translatable" bash -c ". '$scripts/lib.sh'; printf '%s\n' \"\${OUR_WINS_PATTERNS[@]}\" \"\${REPAIR_EDIT_DENY_PATTERNS[@]}\" \"\${REPAIR_EDIT_ALLOW_PATTERNS[@]}\" | glob_alternation >/dev/null"

# ---- 6. fork scaffolding and upstream CI are denied by the same function ----------------------------------------------------------------
echo "everything our_wins_path or foreign_ci_path refuses, and everything under .github, is denied"
n_bad=0
for p in custom/BASE custom/scripts/lib.sh .github/pull_request_template.md .github/workflows/custom-gates.yml CUSTOM.md CLAUDE.md .claude/skills/fork-x/SKILL.md .github/workflows/ci.yml .github/dependabot.yml .github/ISSUE_TEMPLATE/bug.md .git/config; do
  if ! repair_edit_denied_path "$p"; then bad "$p must be denied"; n_bad=$((n_bad + 1)); fi
done
[ "$n_bad" -gt 0 ] || ok "fork scaffolding, workflows, dependabot, .git: all denied"
for p in src/main/index.ts mobile/src/m.ts docs/site/content/docs/settings.mdx; do if repair_edit_denied_path "$p"; then bad "$p must not be denied"; else ok "$p is not denied"; fi; done
for p in docs/site/content/docs/meta.json docs/site/content/docs/CLAUDE.md docs/site/content/docs/a.md docs/site/contentx/a.mdx docs/site/a.mdx docs/agents-md-refs/a.mdx; do
  if repair_edit_denied_path "$p"; then ok "$p is denied"; else bad "$p must be denied"; fi
done
check "a file at the repository root is denied" repair_edit_denied_path README.md
check ".git and everything below it is denied (git itself never stores such a path in a tree, so only the case matcher can be asked)" bash -c ". '$scripts/lib.sh'; repair_edit_denied_path .git/config && repair_edit_denied_path src/.git/config && repair_edit_denied_path .git"

exit "$([ "$fails" -eq 0 ] && echo 0 || echo 1)"
