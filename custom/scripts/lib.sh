#!/usr/bin/env bash
# Shared helpers for custom/scripts/*. Source it; never run it.
# Conventions: every script runs with the checked-out repo as the current directory, reads
# plain environment variables (never `${{ }}` text pasted into a command) and writes its
# machine-readable state to $SYNC_OUT (a directory outside the working tree).

set -euo pipefail

UPSTREAM_REPO="stablyai/orca"
UPSTREAM_URL="https://github.com/${UPSTREAM_REPO}.git"
# Only desktop releases: `mobile-android-v0.0.64` and friends are never merged.
export TAG_RE='^v[0-9]+\.[0-9]+\.[0-9]+$'

log() { printf '%s\n' "$*" >&2; }
die() { printf '::error::%s\n' "$*" >&2; exit 1; }
notice() { printf '::notice::%s\n' "$*" >&2; }
warn() { printf '::warning::%s\n' "$*" >&2; }

# gh_out NAME VALUE: step output (stdout when not running in Actions, so tests can read it).
gh_out() {
  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    printf '%s=%s\n' "$1" "$2" >> "$GITHUB_OUTPUT"
  else
    printf 'OUTPUT %s=%s\n' "$1" "$2"
  fi
}

# branch_sha REPO BRANCH: the commit the branch points at, or nothing when it does not exist. For a missing branch `gh api` prints the
# 404 JSON on STDOUT (stderr only gets "gh: Not Found"), so `|| true` alone turns "missing" into a value; only a 40-hex sha is accepted.
branch_sha() {
  local out
  out="$(gh api "repos/$1/git/ref/heads/$2" --jq .object.sha 2>/dev/null)" || return 0
  if [[ "$out" =~ ^[0-9a-f]{40}$ ]]; then printf '%s' "$out"; fi
  return 0
}

# model_api_refused STATUS: the model provider turned the call away for a reason only a person can fix (401/403: key rejected, 402: no balance).
model_api_refused() { [[ "$1" =~ ^[0-9]+$ ]] && [ "$1" -ge 401 ] && [ "$1" -le 403 ]; }

# model_prices MODEL: dollars per million tokens, "IN OUT CACHED" (cached = cache READ), from the built-in table of the models the agent runs on
# (the OCGO account's price list). Prints nothing for a model that is not in the table: the caller stops, so no round is priced by a guess.
# Cache WRITE is $0.12 for deepseek-v4.1-flash (the same as its input price, so the cache-creation tokens that `agent_usage_tokens` counts with the
# fresh input are priced exactly) and $0.125 for claude-haiku-5-5 (a round is priced at its main model's rates, so that figure is not applied).
model_prices() {
  case "$1" in
    deepseek-v4.1-flash) printf '0.12 0.48 0.0024' ;;
    claude-haiku-5-5) printf '0.10 0.50 0.01' ;;
  esac
  return 0
}

# model_cost_usd FRESH_IN CACHED_IN OUT PRICE_IN PRICE_CACHED PRICE_OUT: dollars with 4 decimals; the prices are per million tokens.
# agent_usage_tokens FILE: the tokens of a whole model round, read from the claude CLI's final result in FILE, as
# `<uncached input> <cached input> <cache creation> <output>`. The CLI's top-level `usage` is the whole session in most runs but only
# the LAST turn in others (num_turns 1 next to 5.7M cached tokens in `modelUsage`, seen 2026-11-22), so each count is the larger of
# `usage` and the sum over `modelUsage`, which always covers the session. Prints `0 0 0 0` for a file that is not JSON.
agent_usage_tokens() {
  jq -r '
    def num: if type == "number" and . >= 0 then floor else 0 end;
    def mu(k): ([(.modelUsage // {}) | if type == "object" then .[] else empty end | if type == "object" then (.[k] | num) else 0 end] | add // 0);
    def big(a; b): if a > b then a else b end;
    [ big((.usage.input_tokens | num); mu("inputTokens")),
      big((.usage.cache_read_input_tokens | num); mu("cacheReadInputTokens")),
      big((.usage.cache_creation_input_tokens | num); mu("cacheCreationInputTokens")),
      big((.usage.output_tokens | num); mu("outputTokens")) ] | map(tostring) | join(" ")' "$1" 2>/dev/null || echo "0 0 0 0"
}

# descendants PID / kill_tree PID [GRACE]: every process below PID (deepest first), and a stop that leaves none of them: TERM to the whole tree, then up to
# GRACE seconds (default 1) for it to go, then KILL for what is left. Used where a stop must not leave Electron, Xvfb or a model CLI running.
descendants() {
  local c
  command -v pgrep >/dev/null 2>&1 || return 0
  for c in $(pgrep -P "$1" 2>/dev/null || true); do descendants "$c"; printf '%s\n' "$c"; done
}
kill_tree() {
  local pids p grace="${2:-1}" alive
  pids="$(descendants "$1") $1"
  for p in $pids; do kill -TERM "$p" 2>/dev/null || true; done
  for _ in $(seq 1 "$grace"); do
    sleep 1
    alive=0
    for p in $pids; do if kill -0 "$p" 2>/dev/null; then alive=1; fi; done
    [ "$alive" = 1 ] || break
  done
  for p in $pids; do kill -KILL "$p" 2>/dev/null || true; done
  return 0
}

# stream_last_result FILE: the CLI's final `result` event in a stream-json transcript (the same object `--output-format json` prints), one line, or
# nothing. A cut-off last line or a line that is not JSON is skipped.
stream_last_result() {
  jq -R -c 'fromjson? | select(type == "object" and .type == "result")' "$1" 2>/dev/null | tail -n 1 || true
}

# stream_partial FILE: when the CLI ended without a `result` event (the wall clock or the stall watchdog stopped it), the result its transcript
# supports, in the same shape as the real one so that agent_usage_tokens and finish read it unchanged: one `assistant` message per model call
# (the CLI splits a message into one event per content block with the same message.id), the token counts of the last event of each message,
# `subtype: "partial"`. The counts are a LOWER bound (the usage of a streamed message is read when it starts). Nothing when the file holds no event.
stream_partial() {
  jq -R -n -c '
    def n: if type == "number" and . >= 0 then floor else 0 end;
    reduce (inputs | fromjson? | select(type == "object")) as $e ({events: 0, msgs: {}, tools: 0};
      .events += 1
      | if $e.type == "assistant" then
          (if (($e.message.id? // null) | type) == "string" then .msgs[$e.message.id] = ($e.message.usage? // {}) else . end)
          | .tools += ([($e.message.content? // [])[]? | select(type == "object" and .type == "tool_use")] | length)
        else . end)
    | select(.events > 0)
    | . as $s
    | def sum(k): [$s.msgs[] | (.[k]? | n)] | add // 0;
      {type: "result", subtype: "partial", is_error: true, partial: true, num_turns: ($s.msgs | length), tool_calls: $s.tools, transcript_events: $s.events,
       usage: {input_tokens: sum("input_tokens"), output_tokens: sum("output_tokens"), cache_read_input_tokens: sum("cache_read_input_tokens"),
               cache_creation_input_tokens: sum("cache_creation_input_tokens")}, usage_is_lower_bound: true, result: ""}' "$1" 2>/dev/null || true
}

model_cost_usd() {
  LC_ALL=C awk -v f="$1" -v c="$2" -v o="$3" -v pi="$4" -v pc="$5" -v po="$6" 'BEGIN { printf "%.4f", (f * pi + c * pc + o * po) / 1e6 }'
}

# Refs and branch names that come from workflow inputs are untrusted text.
valid_ref() { [[ "$1" =~ ^[A-Za-z0-9._/-]{1,100}$ ]] && [[ "$1" != -* ]] && [[ "$1" != *..* ]]; }

# semver_gt A B: true when A is a strictly higher version than B (leading v ignored).
semver_gt() {
  local a="${1#v}" b="${2#v}"
  [ "$a" != "$b" ] && [ "$(printf '%s\n%s\n' "$a" "$b" | sort -V | tail -n 1)" = "$a" ]
}

# The one identity the automation commits and opens PRs as. Upstream's own release commits carry the same name and email (its
# release bot is github-actions too), so this identity alone never proves a commit is ours: see stale-sync-pr.sh.
# AUTOMATION_LOGIN_RE matches the login `gh` reports for it (a PR author is `app/github-actions`, a comment author `github-actions[bot]`).
AUTOMATION_NAME="github-actions[bot]"
AUTOMATION_EMAIL="41898282+github-actions[bot]@users.noreply.github.com"
AUTOMATION_LOGIN_RE='^(app/)?github-actions(\[bot\])?$'

# git identity for commits made by the automation (local config only).
set_git_identity() {
  git config user.name "$AUTOMATION_NAME"
  git config user.email "$AUTOMATION_EMAIL"
}

sync_out() { : "${SYNC_OUT:?SYNC_OUT must point at a directory outside the working tree}"; mkdir -p "$SYNC_OUT"; }

# facts_set KEY JSON_VALUE: set one top-level key in $SYNC_OUT/sync-facts.json.
facts_set() {
  sync_out
  local f="$SYNC_OUT/sync-facts.json" tmp
  [ -s "$f" ] || printf '{"schema":1}\n' > "$f"
  tmp="$(mktemp)"
  jq --arg k "$1" --argjson v "$2" '.[$k] = $v' "$f" > "$tmp" && mv "$tmp" "$f"
}

# facts_get JQ_EXPR: read from the facts file.
facts_get() { jq -r "$1" "$SYNC_OUT/sync-facts.json"; }

# Fetch upstream objects without blobs (the clone is blobless and stays that way).
fetch_upstream() {
  git remote get-url stablyai >/dev/null 2>&1 || git remote add stablyai "$UPSTREAM_URL"
  local spec
  for spec in "$@"; do
    git fetch --no-tags --filter=blob:none --quiet stablyai "$spec"
  done
}

# Fork scaffolding: paths that are not product code, that upstream never owns, and where our side always wins a merge.
# ONE list, two uses, so they cannot drift apart: our_wins_path matches a file path against it with `case`, and
# customization_log_pathspecs turns it into git pathspecs (git's default pathspec matching lets `*` match `/`, like `case` does).
# test-scaffolding-paths.sh asserts that the two agree.
OUR_WINS_PATTERNS=('custom/*' '.github/pull_request_template.md' '.github/workflows/custom-*' 'CUSTOM.md' 'CLAUDE.md' '.claude/skills/fork-*')

# Does the file path match one of the "our side always wins" patterns?
our_wins_path() {
  local pat
  for pat in "${OUR_WINS_PATTERNS[@]}"; do
    # shellcheck disable=SC2254 # the pattern is meant to be a glob
    case "$1" in $pat) return 0 ;; esac
  done
  return 1
}

# release_edit_path_ok UPSTREAM_SHA PATH: may a repair round edit PATH because the hunk-survival check named it? Its hunk-survival.json
# comes from a gates artifact written by a job that also runs third-party install and test code, so it is not trusted: PATH must be a
# plain relative path, not fork scaffolding or upstream CI, and a FILE that exists in the new release's tree (git cat-file on the tree
# only, no blob is fetched). A made-up path therefore widens nothing. Never edits, only answers (0 = ok).
release_edit_path_ok() {
  local sha="$1" p="$2"
  case "$p" in
    '' | /* | ./* | ../* | */./* | */../* | */.. | */. | . | .. | .git | .git/* | */.git | */.git/* | *$'\n'* | *$'\r'*) return 1 ;;
  esac
  if our_wins_path "$p" || foreign_ci_path "$p"; then return 1; fi
  [ "$(git cat-file -t "$sha:$p" 2>/dev/null)" = blob ]
}

# Pathspecs (one per line) that keep fork scaffolding out of a git log of our customization commits: every our-wins pattern,
# plus all of .github (fork CI, and the upstream CI the fork drops). Pass them after `-- .` to `git log`.
customization_log_pathspecs() {
  printf ':(exclude)%s\n' "${OUR_WINS_PATTERNS[@]}" '.github/*'
}

# customization_log BASE_SHA: the customization commits (trailer Orca-Custom-Patch) reachable from BASE_SHA that change
# product code, newest first, as "- <hash>: <subject>" plus the body. Commits that only touch fork scaffolding are left out.
customization_log() {
  local -a excludes=()
  local x
  while IFS= read -r x; do excludes+=("$x"); done < <(customization_log_pathspecs)
  git log --no-merges --grep='^Orca-Custom-Patch:' --format='- %h: %s%n%b' "$1" -- . "${excludes[@]}"
}

# trunc_bytes N: copy at most the first N bytes of stdin to stdout and READ ALL of stdin. Use it instead of `| head -c N` in
# a script that runs with `set -o pipefail`: `head` exits once it has its N bytes, the producer then writes into a closed
# pipe and dies of SIGPIPE, pipefail turns that into exit 141, and `set -e` ends the script (the sync's model step died of
# exactly this when the customization log passed 6000 bytes). Here the producer always finishes, so a pipeline's status is
# the producer's real one. Bytes, not characters (a multibyte character can be cut), like head -c.
trunc_bytes() {
  head -c "$1"
  cat > /dev/null
}

# Workflow files and dependabot config that upstream owns and the fork must not carry.
foreign_ci_path() {
  case "$1" in
    .github/workflows/custom-*) return 1 ;;
    .github/workflows/*|.github/dependabot.yml|.github/dependabot.yaml) return 0 ;;
  esac
  return 1
}

# strip_ansi: remove terminal colour codes from stdin (CI logs keep them).
strip_ansi() { perl -pe 's/\e\[[0-9;?]*[A-Za-z]//g'; }

# Conflict markers in a file. count_markers counts conflict HUNKS (one `<<<<<<<` start line per hunk; the `>>>>>>>` end
# line of the same hunk is not a second one). has_markers is the detection: any marker line at all, including the
# `|||||||` ancestor line of the zdiff3 style.
count_markers() { grep -a -c -E '^<<<<<<< ' -- "$1" 2>/dev/null || true; }
has_markers() { grep -a -q -E '^(<<<<<<<|>>>>>>>|\|\|\|\|\|\|\|) ' -- "$1" 2>/dev/null; }

# A model cannot delete a file (its tools can only read and edit). To drop a file of a modify/delete conflict (upstream deleted it, or
# we did) it replaces the WHOLE file with this one line, and sync-merge.sh finish removes it. Never honoured anywhere else.
DELETE_SENTINEL="DELETE-THIS-FILE"
is_delete_request() { # PATH
  [ -f "$1" ] && [ "$(wc -c < "$1" | tr -d ' ')" -le 64 ] && [ "$(tr -d '[:space:]' < "$1")" = "$DELETE_SENTINEL" ]
}

# What a repair round may NOT edit through its broad scope (the whole release tree, see allowed_edit_tsv), ONE list for every reader:
# repair_edit_denied_path matches a path against it with `case` (and against our_wins_path and foreign_ci_path first), and
# release_editable_files turns the same patterns into one regular expression for the 30000 paths of a release tree, so a path cannot be
# denied by one and allowed by the other (test-repair-edit-scope.sh walks a whole tree through both). `*` matches `/`, like in case.
# Only [A-Za-z0-9_.*/@+-] may appear in a pattern (glob_alternation turns them into a regex; a pattern with another character stops the script).
# A file at the repository root is never editable through the broad scope either (repair_edit_denied_path). These stay editable when a
# conflict, a customization commit (`owned`) or the hunk-survival gate (`moved`) names them: the broad scope only ADDS paths.
REPAIR_EDIT_DENY_PATTERNS=(
  # dot files and dot directories anywhere: .git*, .github, .claude, .husky, .env*, .npmrc, .pnpmfile*, .oxlintrc.json, .oxfmtrc.json, .mcp.json
  '.*' '*/.*'
  # install, build and release surface: the gates install and run third-party code, and the release is built, signed and published from the result
  'node_modules/*' '*/node_modules/*' '*/package.json' '*pnpm-lock.yaml' '*pnpm-workspace.yaml' 'patches/*' '*/patches/*'
  '*/Cargo.*' '*.gradle' '*/Gemfile*' '*/build.rs' '*.gyp*' '*.sh' '*.config.*' '*/tsconfig*.json' 'Casks/*' 'resources/*'
  # what no gate of ours builds or checks, or that is built into the shipped apps outside TypeScript: native and mobile native code, cloud services,
  # docs and examples, platform manifests, Dockerfiles, YAML, binary assets (a failing check can never be fixed there, and it ships or deploys)
  'native/*' 'cloud/*' 'docs/*' 'examples/*' 'mobile/plugins/*' 'mobile/modules/*' 'mobile/packages/*' 'mobile/assets/*'
  '*/Dockerfile*' '*.yml' '*.yaml' '*/app.json' '*/eas.json' '*.plist' '*.entitlements' '*.xml' '*.pbxproj' '*.xcconfig' '*.podspec'
  '*.swift' '*.kt' '*.rs' '*.m' '*.mm' '*.c' '*.cc' '*.cpp' '*.h' '*.py' '*.sql'
  '*.png' '*.jpg' '*.jpeg' '*.webp' '*.gif' '*.ico' '*.icns' '*.woff' '*.woff2' '*.ttf' '*.mp3' '*.mp4' '*.wav' '*.pdf'
  'mobile/fastlane/*' '*.rb' '*/google-services.json' '*.md' '*.mdx'
  # gates and tests: a round must not turn a gate green by weakening it
  'config/*' 'tests/*' '*/tests/*' '*/test/*' '*/testing/*' '*/test-*' '*test-support*' '*fixtures*' '*.fixture.*' '*mock*' '*-test-*' '*_test.*'
  '*/__*__/*' '*.test.*' '*.spec.*' '*.test-*' '*.snap' '*.setup.*' '*ratchet*' '*baseline*' '*/scripts/*'
  '*/goldens/*' '*golden*' 'mobile/rpc-foundation/*.json' '*/live-probe/*' '*.eval.*'
  # generated files (a generator script writes them) and the inputs of the skill generators
  '*.generated.*' '*/generated/*' '*.gen.*' '*/bundled-skill-guides.ts' 'skills/*' 'skill-guides/*' 'skill-stubs/*'
  # instructions that an agent reads
  '*/AGENTS.md' '*/CLAUDE.md'
)

# The one exception to the list: the pages of the documentation site. Upstream's unit tests read them (the settings table must state the app's
# defaults, and a customization changes those), so a repair round has to be able to correct a page. No gate or release builds them into the app.
REPAIR_EDIT_ALLOW_PATTERNS=('docs/site/content/*.mdx')

# repair_edit_denied_path PATH: may the broad scope NOT offer PATH? (0 = denied)
repair_edit_denied_path() {
  local pat
  case "$1" in */*) ;; *) return 0 ;; esac
  if our_wins_path "$1" || foreign_ci_path "$1"; then return 0; fi
  for pat in "${REPAIR_EDIT_ALLOW_PATTERNS[@]}"; do
    # shellcheck disable=SC2254 # the pattern is meant to be a glob
    case "$1" in $pat) return 1 ;; esac
  done
  for pat in "${REPAIR_EDIT_DENY_PATTERNS[@]}"; do
    # shellcheck disable=SC2254 # the pattern is meant to be a glob
    case "$1" in $pat) return 0 ;; esac
  done
  return 1
}

# glob_alternation: stdin = one glob per line (only [A-Za-z0-9_.*/@+-], `*` matches anything including `/`), stdout = one anchored extended
# regular expression that matches a path matched by any of them. Exits 1 on a pattern with another character.
glob_alternation() {
  awk '
    !/^[A-Za-z0-9_.*\/@+-]+$/ { bad = 1; next }
    { g = $0; gsub(/\./, "\\.", g); gsub(/\+/, "\\+", g); gsub(/\*/, ".*", g); re = re (re == "" ? "" : "|") g }
    END { if (bad) exit 1; print "^(" re ")$" }'
}

# release_editable_files UPSTREAM_SHA: the paths (one per line) of the regular files (mode 100644 and 100755: no symlink, no submodule) of the
# release's tree that the broad scope offers: not at the root, not fork scaffolding (OUR_WINS_PATTERNS), not upstream CI, not on the deny list.
# One `git ls-tree` (trees only, no blob is fetched) and one awk pass, about 0.2 s for 36000 paths. A path git has to quote (a tab, a quote,
# a backslash) is left out.
release_editable_files() {
  local re allow
  allow="$(printf '%s\n' "${REPAIR_EDIT_ALLOW_PATTERNS[@]}" | glob_alternation)" || die "a pattern of REPAIR_EDIT_ALLOW_PATTERNS cannot be translated"
  re="$(printf '%s\n' "${OUR_WINS_PATTERNS[@]}" "${REPAIR_EDIT_DENY_PATTERNS[@]}" | glob_alternation)" || die "a pattern of OUR_WINS_PATTERNS or REPAIR_EDIT_DENY_PATTERNS has a character glob_alternation cannot turn into a regex"
  # The regex goes in through the environment: awk -v would process the backslashes in it.
  git -c core.quotePath=false ls-tree -r --full-tree "$1" | DENY_RE="$re" ALLOW_RE="$allow" awk -F'\t' '
    BEGIN { deny = ENVIRON["DENY_RE"]; allow = ENVIRON["ALLOW_RE"] }
    { split($1, m, " ") }
    m[1] != "100644" && m[1] != "100755" { next }
    { p = $2 }
    p == "" || substr(p, 1, 1) == "\"" || index(p, "/") == 0 || (p ~ deny && p !~ allow) { next }
    { print p }'
}

# repair_new_file_path_ok PATH: may a repair round ADD a file at PATH? A plain relative path under src/, not on the deny list, and not a type
# declaration (an ambient `declare module` could turn the typecheck green).
repair_new_file_path_ok() {
  case "$1" in
    src/*) ;;
    *) return 1 ;;
  esac
  case "$1" in
    *$'\n'* | *$'\r'* | *$'\t'* | *//* | */./* | */../* | */. | */.. | */ | *.d.ts | *.d.mts | *.d.cts) return 1 ;;
  esac
  ! repair_edit_denied_path "$1"
}

# The most new files a repair round may keep (read by sync-merge.sh finish), and the largest one (bytes). A model that needs more than that is not
# repairing a merge.
# shellcheck disable=SC2034
REPAIR_NEW_FILES_MAX=200 # a sanity bound only: splitting large files needs many, and dropping one breaks its imports
REPAIR_NEW_FILE_MAX_BYTES=1048576

# repair_new_file_keepable PATH: finish keeps the untracked file PATH that a repair round created (run from the root of the work tree): a path
# repair_new_file_path_ok accepts, a regular file (no symlink, no directory above it that is one), small.
repair_new_file_keepable() {
  local d
  repair_new_file_path_ok "$1" || return 1
  [ -f "$1" ] && [ ! -L "$1" ] || return 1
  [ "$(wc -c < "$1" | tr -d ' ')" -le "$REPAIR_NEW_FILE_MAX_BYTES" ] || return 1
  d="$(dirname -- "$1")"
  [ "$(cd -- "$d" && pwd -P)" = "$(pwd -P)/$d" ]
}

# allowed_edit_tsv FACTS REPAIR UPSTREAM_SHA: the files a model round may edit, one `<kind><TAB><path>` per line, sorted by path, from the facts
# of the candidate and (reading $SYNC_OUT/our-files.txt and $SYNC_OUT/extra-edit-files.txt) the repair extras. REPAIR is 1 or empty.
# kind: the conflict kind (content, both-added, deleted-by-them, deleted-by-us, other), `owned` (a file our customization commits own),
# `failing-test` (a test or spec of the new release that failed in the previous check; sync-merge.sh finish reverts a weakened one), `moved` (a
# file the hunk-survival gate named), `new` (a file an earlier repair round added: facts.repair_new_files) or `release` (every other
# file of the new release, see below). ONE list for two readers, so they cannot drift apart: sync-merge.sh finish enforces it (only the paths),
# and agent-round.sh prepare hands it to the stop check the agent runs inside (agent-stop-check.sh). A path keeps the first kind it gets.
# Resolve round: exactly the files the merge left conflicted. Repair round: those plus the files our customization commits own, never fork
# infrastructure (our-wins paths) or upstream CI, the new paths of moved files, each checked again against the new release's tree, the new files
# earlier repair rounds added, and every regular file of the new release's tree that is not on REPAIR_EDIT_DENY_PATTERNS (2026-12-01: the
# upstream sync of v1.4.284 stayed red because its repair round found the cause in an upstream file that no customization owns, and finish reset
# the fix). The release block is last and long (about 30000 lines): readers must not walk it line by line.
allowed_edit_tsv() {
  local facts="$1" repair="$2" upstream_sha="$3" p
  {
    jq -r '.conflicts[] | select(.resolution == "pending" or .resolution == "agent" or .resolution == "unresolved") | "\(.kind)\t\(.path)"' "$facts"
    if [ -n "$repair" ]; then
      if [ -f "$SYNC_OUT/our-files.txt" ]; then
        while IFS= read -r p; do
          [ -n "$p" ] || continue
          if our_wins_path "$p" || foreign_ci_path "$p"; then continue; fi
          printf 'owned\t%s\n' "$p"
        done < "$SYNC_OUT/our-files.txt"
      fi
      if [ -s "$SYNC_OUT/failing-tests.txt" ]; then
        while IFS= read -r p; do
          case "$p" in *.test.* | *.spec.*) ;; *) continue ;; esac
          if release_edit_path_ok "$upstream_sha" "$p"; then printf 'failing-test\t%s\n' "$p"; fi
        done < "$SYNC_OUT/failing-tests.txt"
      fi
      if [ -s "$SYNC_OUT/extra-edit-files.txt" ]; then
        while IFS= read -r p; do
          [ -n "$p" ] || continue
          if release_edit_path_ok "$upstream_sha" "$p"; then
            printf 'moved\t%s\n' "$p"
          else
            log "ignoring $(printf '%s' "$p" | tr -c '[:print:]' '?' | cut -c1-200) in extra-edit-files.txt: not an editable file of the new release"
          fi
        done < "$SYNC_OUT/extra-edit-files.txt"
      fi
      while IFS= read -r p; do
        [ -n "$p" ] || continue
        if repair_new_file_path_ok "$p"; then printf 'new\t%s\n' "$p"; fi
      done < <(jq -r '(.repair_new_files // [])[] | strings' "$facts")
      # A tree that cannot be read narrows the scope to the groups above; it never widens it.
      release_editable_files "$upstream_sha" | awk '{ print "release\t" $0 }' || log "the release tree of $upstream_sha could not be listed: the broad repair scope is empty"
    fi
  } | awk -F'\t' '!seen[$2]++' | LC_ALL=C sort -t "$(printf '\t')" -k2,2
}

# gate_pair LIST KEY: the value of KEY in a "0=x 1=y" list (empty when the key is absent).
gate_pair() {
  local pair
  for pair in $1; do
    if [ "${pair%%=*}" = "$2" ]; then printf '%s' "${pair#*=}"; return 0; fi
  done
  return 0
}

# round_score ALL_DIR N: print how bad round N's candidate is (lower wins); return 1 when the round left no candidate (no
# sync-facts.json or no merge.bundle, e.g. its job crashed). ALL_DIR holds the downloaded round-N/ and gates-N-*/ directories.
# Resolved merge: how much is left to fix, 0 (green) and up: the sum over its failed gates of the gate's `count` (gate_error_count in
# gate-details.sh; 1 when a record has none), plus 25 for each gate that could not run because the dependency install failed. Not
# capped in practice, so 1500 -> 250 type errors reads as progress (stale-sync-pr.sh). SCORE_NO_GATES when its gates never reported.
# Unresolved merge: SCORE_UNRESOLVED plus the number of files still open (at least 1), so a candidate that resolved more of them
# wins and any candidate that really passed or failed its gates beats every unresolved one. SCORE_KEY_LEAK when the round's output
# contained the API key (its edits were discarded): it loses to everything, even to a candidate with every file unresolved.
# With GATES_RESULT/GATES_FAILED (the job results and `failed` outputs of the gates jobs, "0=x 1=y", set by the workflow): a
# resolved round whose gate job result is not `success` or whose `failed` output is not a number (round abandoned, cancelled,
# timed out or crashed) scores SCORE_NO_GATES, like gates that never reported: any candidate whose gates really finished and
# reported a count (green 0, or red N > 0) beats it, and pick-repair-base.sh does not use it as a base. A `skipped` gate job keeps
# the old rule (its round did not run gates; files are normally absent, so it already scores SCORE_NO_GATES). A failure the job's `failed` output counts
# and no gates.json records (a crashed gate job counted by custom-gates' result job) adds 25, so it cannot read as green.
# The tiers are far above any count of errors a release can have.
SCORE_UNRESOLVED=1000000000
SCORE_NO_GATES=$SCORE_UNRESOLVED
SCORE_KEY_LEAK=2000000000
round_score() {
  local all="$1" n="$2" d score=$SCORE_NO_GATES g result failed_out failed_count="" has_files=false top=$((SCORE_UNRESOLVED - 1))
  local -a files=()
  d="$all/round-$n"
  [ -s "$d/sync-facts.json" ] && [ -s "$d/merge.bundle" ] || return 1
  if [ "$(jq -r '.unresolved' "$d/sync-facts.json")" != true ]; then
    for g in "$all"/gates-"$n"-*/gates.json; do if [ -s "$g" ]; then files+=("$g"); fi; done
    if [ "${#files[@]}" -gt 0 ]; then
      has_files=true
      failed_count="$(jq -s '[.[].gates[] | select(.status == "fail")] | length' "${files[@]}")"
      score="$(jq -s --argjson top "$top" '[.[].gates[]
        | if .status == "fail" then (.count // 1 | if type == "number" then floor else 1 end | if . < 1 then 1 else . end)
          elif .status == "skip" and ((.note // "") | startswith("skipped: dependency install failed")) then 25
          else 0 end] | add // 0 | if . > $top then $top else . end' "${files[@]}")"
    fi
    if [ -n "${GATES_RESULT:-}" ]; then
      result="$(gate_pair "$GATES_RESULT" "$n")"
      failed_out="$(gate_pair "${GATES_FAILED:-}" "$n")"
      if [ "$result" != skipped ]; then
        if [ "$result" != success ] || ! [[ "$failed_out" =~ ^[0-9]+$ ]]; then
          score=$SCORE_NO_GATES
        elif [ "$has_files" = true ]; then
          if [ "$failed_out" -gt "$failed_count" ]; then score=$((score + 25 * (failed_out - failed_count))); fi
          if [ "$score" -gt "$top" ]; then score=$top; fi
        elif [ "$failed_out" -gt 0 ]; then
          score=$((25 * failed_out))
        else
          score=$SCORE_NO_GATES
        fi
      fi
    fi
  else
    score=$((SCORE_UNRESOLVED + $(jq -r '[((.unresolved_files // []) | length), 1] | max' "$d/sync-facts.json")))
  fi
  if [ "$(jq -r '.key_leak // false' "$d/sync-facts.json")" = true ]; then score=$SCORE_KEY_LEAK; fi
  printf '%s\n' "$score"
}

# failing_gates_block TOTAL_BYTES GATES_JSON...: the text of the failing gates for a repair prompt, one "### <gate> (exit N)" section each.
# A gate's text is its `details` (the failure excerpt run-gates.sh records; cut from the START when too long) or, for a gates.json that has
# none, its `output_tail` (cut from the END, where the failure is). The budget is shared FAIRLY: gates are served shortest first and each
# may take at most an equal share of what is left, so a gate with little to say frees room for the others and one huge gate cannot starve
# the rest (with one shared budget the first gates filled it, and the e2e ratchet output never reached round 3 of v1.4.265). Everything is
# counted in BYTES, like the caller's trunc_bytes (which cuts the END of the block, i.e. the last gates in gate order: e2e-ratchet, mobile-web, e2e): each
# gate first sets aside the real size of its header, its cut marker and its newline, the rest is shared, and a cut falls on a character
# boundary. So the block is never over TOTAL_BYTES and every gate keeps a section (unless TOTAL_BYTES is below about 150 per gate).
failing_gates_block() {
  local total="$1"; shift
  jq -r -s --argjson total "$total" '
    def bytes: utf8bytelength;
    def head_fit($b): . as $s | if ($s | bytes) <= $b then $s else
      ({lo: 0, hi: ($s | length)} | until(.lo >= .hi; (((.lo + .hi + 1) / 2) | floor) as $m | if ($s[:$m] | bytes) <= $b then .lo = $m else .hi = ($m - 1) end) | $s[:.lo]) end;
    def tail_fit($b): . as $s | if ($s | bytes) <= $b then $s else
      ({lo: 0, hi: ($s | length)} | until(.lo >= .hi; (((.lo + .hi + 1) / 2) | floor) as $m | if ($s[-$m:] | bytes) <= $b then .lo = $m else .hi = ($m - 1) end) | if .lo == 0 then "" else $s[-(.lo):] end) end;
    [.[].gates[]? | select(.status == "fail")] as $g
    | ($g | length) as $n
    | if $n == 0 then empty else
        ($g | to_entries | map(.key as $i | .value as $v
          | (($v.details // "") != "") as $det
          | (($v.details // "") as $d | if $d != "" then $d else ($v.output_tail // "") end) as $t
          | ("### \($v.name) (exit \($v.exit_code))\(if $det then " - failure excerpt" else " - end of the log" end)\n") as $h
          | (if $det then "\n[... cut to fit; the rest is in the gates artifact]" else "[... start cut ...]\n" end) as $m
          | {i: $i, head: $h, mark: $m, detailed: $det, text: $t, tb: ($t | bytes), over: (($h | bytes) + ($m | bytes) + 1)})) as $e
        | (reduce ($e | sort_by(.tb))[] as $x ({rem: ([($total - ($e | map(.over) | add)), 0] | max), left: $n, out: []};
            ([$x.tb, ((.rem / .left) | floor)] | min) as $a
            | .out += [$x + {allow: $a}] | .rem -= $a | .left -= 1)).out
        | sort_by(.i)[]
        | . as $x
        | $x.head + (if $x.tb <= $x.allow then $x.text
                     elif $x.detailed then ($x.text | head_fit($x.allow)) + $x.mark
                     else $x.mark + ($x.text | tail_fit($x.allow)) end)
      end' "$@"
}

# Generated files are never merged by hand or by a model: upstream's version wins and the reviewer is told.
generated_path() {
  case "$1" in
    *.generated.*|*/generated/*) return 0 ;;
  esac
  return 1
}

# regen_lockfile: reconcile pnpm-lock.yaml with package.json, run from the repository root. Upstream's pnpmfile
# (config/pnpmfile.cjs, .pnpmfile.cjs) is JavaScript that pnpm executes during resolution (measured: a hostile pnpmfile
# runs under a plain `--lockfile-only`), so it is ignored, together with lifecycle scripts. pnpm still READS package.json
# (including `packageManager`), pnpm-workspace.yaml (including configDependencies) and .npmrc from the merged tree.
# Ignoring it makes pnpm drop the `pnpmfileChecksum:` line from the lockfile, and `pnpm install --frozen-lockfile`
# (the install gate, the release build) refuses a lockfile whose checksum does not match the pnpmfile. So the line is
# put back, computed here: pnpm's value is `sha256-` + base64 of the sha256 of the file's bytes.
regen_lockfile() {
  pnpm install --lockfile-only --ignore-scripts --ignore-pnpmfile --no-frozen-lockfile >&2
  local pf sum
  pf="$(sed -n -E "s/^pnpmfile:[[:space:]]*[\"']?([^\"'#[:space:]]+).*/\\1/p" pnpm-workspace.yaml 2>/dev/null)"
  pf="${pf%%$'\n'*}" # the first match; taken after sed has finished, so sed can never be cut off by a closed pipe
  [ -n "$pf" ] || pf=.pnpmfile.cjs
  [ -f "$pf" ] || return 0
  sum="sha256-$(openssl dgst -sha256 -binary "$pf" | base64 | tr -d '\n')"
  # The lockfile can hold several YAML documents; the project's is the last one. The line goes before the first of the
  # keys pnpm writes after it, with a blank line after it, exactly where pnpm itself writes it.
  awk -v sum="$sum" '
    { line[NR] = $0; if ($0 ~ /^lockfileVersion:/) last = NR }
    END {
      for (i = 1; i <= NR; i++) {
        if (i > last && line[i] ~ /^pnpmfileChecksum:/) { print "pnpmfileChecksum: " sum; done = 1; continue }
        if (!done && i > last && line[i] ~ /^(patchedDependencies|importers|packages|snapshots):/) { print "pnpmfileChecksum: " sum; print ""; done = 1 }
        print line[i]
      }
    }' pnpm-lock.yaml > pnpm-lock.yaml.new && mv pnpm-lock.yaml.new pnpm-lock.yaml
}
