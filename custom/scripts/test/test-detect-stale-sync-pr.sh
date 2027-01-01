#!/usr/bin/env bash
# Test for the "an unmerged sync PR is continued, not waited on" decision of detect-release.sh / stale-sync-pr.sh, with a stub `gh`
# (no network, no token). Run: bash custom/scripts/test/test-detect-stale-sync-pr.sh      (needs bash and jq)
# SCRIPTS_DIR=<dir> points it at another copy of the scripts.
#
# The stub answers the REST shapes the script reads from fixture files (a commit with parents/author/committer/message, the events,
# comments and reviews of a PR, the compare status, the PR and release lists) and applies the script's own `--jq` filter to them with
# real jq, so the filters are exercised, not bypassed. Cases: no PR; an open PR of the automation's, ready or draft, current or stale,
# is continued; every safety guard has its own case that leaves the PR alone and says why (head by a person, either identity half
# wrong, another upstream commit, wrong link commit, not opened by the automation, from a fork, base not custom, compare not "ahead",
# two open PRs, any action of a person, an unreadable list, the key-leak banner); the budget (candidates of a tag, candidates without
# progress, the state marker in the description); only a PR the automation closed with the marker counts; an older release with a
# continuable PR goes before a newer one; a rehearsal makes no PR lookups. The stub also serves the PR's commit list with upstream's
# people in it: an implementation that scanned every commit of the PR for a human author would refuse the PR.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
scripts="${SCRIPTS_DIR:-$(cd "$here/.." && pwd)}"
command -v jq >/dev/null 2>&1 || { echo "missing tool: jq"; exit 2; }
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
unset GITHUB_OUTPUT GITHUB_STEP_SUMMARY INPUT_REF INPUT_BASE_BRANCH

fails=0
ok() { printf 'ok   %s\n' "$1"; }
bad() { printf 'FAIL %s\n' "$1"; fails=$((fails + 1)); }

BOT="41898282+github-actions[bot]@users.noreply.github.com"
HUMAN="mail@balakumar.dev"
UP="c91a7a6e2b8f4d0a1c3e5f7091a2b3c4d5e6f708"   # the upstream commit of v1.4.258 (also the stub's answer for the tag)
OLD="1111111111111111111111111111111111111111"  # the previous BASE tag commit
P0="2222222222222222222222222222222222222222"   # custom when the sync started
TIP="3333333333333333333333333333333333333333"  # custom now
LINK="4444444444444444444444444444444444444444"
HEAD="5555555555555555555555555555555555555555"
BRANCH_TIP="6666666666666666666666666666666666666666" # where the sync branch points when it exists (the PR's head or an orphan's)
MSG_HEAD=$'Merge upstream v1.4.258 into custom\n\nUpstream commit: '"$UP"$' (v1.4.258)\nPrevious BASE: v1.0.0\nConflicts: 0 file(s) conflicted\n\nOrca-Custom-Patch: upstream-sync\n'
MSG_LINK=$'Link upstream v1.4.258 to v1.0.0\n\nSynthetic commit made by custom-sync.\n'

mkdir "$tmp/bin"
cat > "$tmp/bin/gh" <<'STUB'
#!/usr/bin/env bash
# Stub gh. Every call is logged. Fixture files live in $FIX; --jq filters are applied with real jq.
echo "$*" >> "$GH_LOG"
args=("$@")
jqprog=""
i=0
while [ "$i" -lt "${#args[@]}" ]; do
  if [ "${args[$i]}" = "--jq" ]; then jqprog="${args[$((i + 1))]}"; fi
  i=$((i + 1))
done
emit() {
  [ -f "$1" ] || { echo "stub gh: no fixture $(basename "$1") for: $*" >&2; exit 1; }
  if [ -n "$jqprog" ]; then jq -r -c "$jqprog" "$1"; else cat "$1"; fi
}
if [ "$1" = pr ] && [ "$2" = view ]; then emit "$FIX/view-$3.json"; exit 0; fi
if [ "$1" = pr ] && [ "$2" = list ]; then
  case "$*" in
    *"--state all"*) # like the real `gh pr list --head`: only the PRs of that branch
      head="" i=0
      while [ "$i" -lt "${#args[@]}" ]; do [ "${args[$i]}" != "--head" ] || head="${args[$((i + 1))]}"; i=$((i + 1)); done
      jq --arg h "$head" '[.[] | select(.headRefName == $h)]' "$FIX/prs-all.json" > "$FIX/prs-head.json"
      emit "$FIX/prs-head.json" ;;
    *"--state open"*) emit "$FIX/prs-open.json" ;;
    *) echo "stub gh: unexpected pr list: $*" >&2; exit 2 ;;
  esac
  exit 0
fi
[ "$1" = api ] || { echo "stub gh: unexpected call: $*" >&2; exit 2; }
path="${2%%\?*}"
case "$path" in
  repos/*/git/ref/heads/custom | repos/*/git/ref/heads/test/*) emit "$FIX/custom-ref.json" ;;
  repos/*/git/ref/heads/sync/*)
    if [ -f "$FIX/branch-exists" ]; then
      echo "{\"object\":{\"sha\":\"$BRANCH_TIP\"}}" | { if [ -n "$jqprog" ]; then jq -r -c "$jqprog"; else cat; fi; }
    else echo '{"message":"Not Found","documentation_url":"https://docs.github.com/rest/git/refs#get-a-reference","status":"404"}'; echo "gh: Not Found (HTTP 404)" >&2; exit 1; fi ;; # the real gh prints the body on stdout
  repos/*/contents/custom/BASE) emit "$FIX/base-file.json" ;;
  repos/stablyai/orca/releases) emit "$FIX/releases.json" ;;
  repos/stablyai/orca/commits/*) echo "{\"sha\":\"$UPSTREAM_SHA\"}" | { if [ -n "$jqprog" ]; then jq -r -c "$jqprog"; else cat; fi; } ;;
  repos/*/compare/*) if [ -f "$FIX/compare-fails" ]; then echo "HTTP 500" >&2; exit 1; fi; emit "$FIX/compare.json" ;;
  repos/*/issues/*/comments) emit "$FIX/comments-$(basename "$(dirname "$path")").json" ;;
  repos/*/issues/*/events) emit "$FIX/events-$(basename "$(dirname "$path")").json" ;;
  repos/*/pulls/*/reviews) emit "$FIX/reviews-$(basename "$(dirname "$path")").json" ;;
  repos/*/pulls/*/comments) emit "$FIX/revcomments-$(basename "$(dirname "$path")").json" ;;
  repos/*/pulls/*/commits) emit "$FIX/pr-commits.json" ;;
  repos/*/git/commits/*) emit "$FIX/commit-$(basename "$path").json" ;;
  # `commits/<sha>` computes the commit's files and stats against its first parent: for a sync merge that is the whole upstream
  # delta (26606 files on v1.4.265), slow or timing out in real life. A script that reads it is wrong even if this fixture could answer.
  repos/*/commits/*) echo "stub gh: $path computes a diff of the whole upstream delta; read git/commits/<sha> instead" >&2; exit 1 ;;
  *) echo "stub gh: no route for: $*" >&2; exit 1 ;;
esac
STUB
chmod +x "$tmp/bin/gh"

# ---- fixture builders -------------------------------------------------------------------------------------------------------
reset() { # a fresh world: custom is at $TIP, BASE file says v1.0.0, no PRs, no branch, compare says "ahead"
  FIX="$tmp/fix"; rm -rf "$FIX"; mkdir -p "$FIX"
  jq -n --arg s "$TIP" '{object: {sha: $s}}' > "$FIX/custom-ref.json"
  jq -n --arg c "$(printf 'v1.0.0\n' | base64)" '{content: $c}' > "$FIX/base-file.json"
  echo '[]' > "$FIX/prs-all.json"; echo '[]' > "$FIX/prs-open.json"
  echo '{"status":"ahead","ahead_by":2}' > "$FIX/compare.json"
  releases v1.4.258
  # What GitHub lists as the PR's commits: upstream's people and upstream's own bot, then ours. Never read by a correct script.
  jq -n --arg e "$BOT" '[{sha:"u1",commit:{author:{email:"neil@example.com"}}},{sha:"u2",commit:{author:{email:"jinjing@example.com"}}},
    {sha:"u3",commit:{author:{email:$e}}}]' > "$FIX/pr-commits.json"
}
releases() { printf '%s\n' "$@" | jq -R -s 'split("\n") | map(select(. != "") | {tag_name: ., draft: false, prerelease: false})' > "$FIX/releases.json"; }
commit() { # SHA PARENTS(comma list) AUTHOR_EMAIL COMMITTER_EMAIL MESSAGE
  jq -n --arg sha "$1" --arg parents "$2" --arg a "$3" --arg c "$4" --arg m "$5" \
    '{sha: $sha, parents: ($parents | split(",") | map(select(. != "")) | map({sha: .})),
      author: {email: $a}, committer: {email: $c}, message: $m}' > "$FIX/commit-$1.json"
}
pristine() { # the automation's merge for UP on top of P0, with its link commit
  commit "$HEAD" "$P0,$LINK" "$BOT" "$BOT" "$MSG_HEAD"
  commit "$LINK" "$UP,$OLD" "$BOT" "$BOT" "$MSG_LINK"
}
BOTLOGIN="github-actions[bot]"
quiet() { # NUMBER: the lists of an untouched PR: only the automation's events, no comments, no reviews, a plain description
  jq -n --arg b "$BOTLOGIN" '[{event: "labeled", actor: {login: $b}}, {event: "labeled", actor: {login: $b}}]' > "$FIX/events-$1.json"
  echo '[]' > "$FIX/comments-$1.json"; echo '[]' > "$FIX/reviews-$1.json"; echo '[]' > "$FIX/revcomments-$1.json"
  body "$1" "**Merge with a MERGE COMMIT (squash is disabled).** Sync of upstream v1.4.258."
}
body() { jq -n --arg b "$2" '{body: $b}' > "$FIX/view-$1.json"; } # NUMBER TEXT
pr() { # STATE [NUMBER] [AUTHOR_LOGIN] [BASE] [CROSS] [HEAD] [DRAFT] [TAG]: add one PR for sync/<tag> to the all-list (an OPEN one quiet)
  local n="${2:-43}"
  jq --argjson n "$n" --arg st "$1" --arg l "${3:-app/github-actions}" --arg b "${4:-custom}" --argjson x "${5:-false}" --arg h "${6:-$HEAD}" --argjson d "${7:-false}" \
    --arg t "sync/${8:-v1.4.258}" \
    '. + [{number: $n, state: $st, headRefName: $t, headRefOid: $h, baseRefName: $b, isCrossRepository: $x, isDraft: $d, author: {login: $l}}]' \
    "$FIX/prs-all.json" > "$FIX/p.tmp" && mv "$FIX/p.tmp" "$FIX/prs-all.json"
  if [ "$1" = OPEN ]; then quiet "$n"; fi
}
comments() { # NUMBER then LOGIN BODY pairs, oldest first
  local n="$1"; shift
  local out="[]"
  while [ "$#" -ge 2 ]; do out="$(jq --arg l "$1" --arg b "$2" '. + [{user: {login: $l}, body: $b}]' <<<"$out")"; shift 2; done
  echo "$out" > "$FIX/comments-$n.json"
}
MARK=$'superseded: custom moved on, syncing again\n\n<!-- custom-sync:superseded -->\n'
closed_by_us() { pr CLOSED "$1"; comments "$1" "github-actions[bot]" "A progress note" "github-actions[bot]" "$MARK"; }

run() { # [INPUT_REF, may be empty] [INPUT_BASE_BRANCH] -> d_out d_rc
  : > "$tmp/gh.log"
  d_rc=0
  d_out="$(env PATH="$tmp/bin:$PATH" GH_LOG="$tmp/gh.log" FIX="$FIX" UPSTREAM_SHA="$UP" BRANCH_TIP="$BRANCH_TIP" \
    GITHUB_REPOSITORY=balakumardev/orca GITHUB_RUN_NUMBER=7 INPUT_REF="${1-v1.4.258}" INPUT_BASE_BRANCH="${2:-custom}" \
    bash "$scripts/detect-release.sh" 2>&1)" || d_rc=$?
}
out_of() { local v; v="$(sed -n "s/^OUTPUT $1=//p" <<<"$d_out")"; printf '%s' "${v%%$'\n'*}"; }
expect_stop() { # NAME REASON_SUBSTRING: proceeds=false, the reason says it, and no replacement is announced
  if [ "$d_rc" = 0 ] && [ "$(out_of proceed)" = false ] && grep -qF -- "$2" <<<"$(out_of reason)" && [ -z "$(out_of replace_pr)" ]; then ok "$1"
  else bad "$1: rc=$d_rc proceed=[$(out_of proceed)] reason=[$(out_of reason)] replace_pr=[$(out_of replace_pr)]"; fi
}
expect_replace() { # NAME NUMBER [GENERATION]
  if [ "$d_rc" = 0 ] && [ "$(out_of proceed)" = true ] && [ "$(out_of replace_pr)" = "$2" ] && [ "$(out_of replace_head)" = "$HEAD" ] \
     && [ "$(out_of generation)" = "${3:-2}" ] \
     && [ "$(out_of orphan_branch)" = true ] && [ "$(out_of orphan_sha)" = "$BRANCH_TIP" ] && [ "$(out_of branch)" = sync/v1.4.258 ] && [ "$(out_of is_test)" = false ]; then ok "$1"
  else bad "$1: rc=$d_rc out=[$d_out]"; fi
}
reads_only() { # detect only reads: no close, comment, delete or push
  if grep -qE 'pr (close|comment|edit|ready)|-X (DELETE|POST|PATCH)|--method' "$tmp/gh.log"; then bad "$1: detect wrote something: $(cat "$tmp/gh.log")"; else ok "$1"; fi
}

# ---- no PR at all -----------------------------------------------------------------------------------------------------------
reset
run
if [ "$d_rc" = 0 ] && [ "$(out_of proceed)" = true ] && [ -z "$(out_of replace_pr)" ] && [ "$(out_of orphan_branch)" = false ] && [ -z "$(out_of orphan_sha)" ] && [ "$(out_of branch)" = sync/v1.4.258 ] && [ "$(out_of generation)|$(out_of prev_stale)|$(out_of prev_score)" = "1|0|" ]; then ok "no PR for the tag: sync it, nothing to replace, no orphan branch (orphan_sha empty)"; else bad "no PR: rc=$d_rc out=[$d_out]"; fi

# ---- a ready PR that did not land is continued, whether custom moved or not ------------------------------------------------
reset; pristine; pr OPEN 43; commit "$HEAD" "$TIP,$LINK" "$BOT" "$BOT" "$MSG_HEAD"; : > "$FIX/branch-exists"
run; expect_replace "an unmerged ready PR whose first parent is the tip of custom is continued" 43
reset; pristine; pr OPEN 43; : > "$FIX/branch-exists"
run
expect_replace "a stale open PR with only automation commits is continued (replace_pr, replace_head, orphan_branch true), although the PR also lists upstream's people" 43
reads_only "detect makes no write call for the replacement (open-pr does it)"
if grep -qF "continuing PR #43 (candidate 2 of at most 8)" <<<"$(out_of reason)"; then ok "the reason names the PR being continued"; else bad "reason: $(out_of reason)"; fi

# ---- every safety guard has its own case ------------------------------------------------------------------------------------
reset; pristine; pr OPEN 43
commit "$HEAD" "$P0,$LINK" "$HUMAN" "$HUMAN" $'Merge remote-tracking branch \'origin/custom\' into sync/v1.4.258\n'
run; expect_stop "a head commit made by a person (a hand-pushed fix or merge) leaves the PR alone" "not the merge commit this automation made"
if grep -qF "left alone" <<<"$(out_of reason)"; then ok "and says it was left alone"; else bad "reason: $(out_of reason)"; fi
reset; pristine; pr OPEN 43; commit "$HEAD" "$P0,$LINK" "$HUMAN" "$BOT" "$MSG_HEAD"
run; expect_stop "the head's AUTHOR is a person while the committer is the bot: left alone" "left alone"
reset; pristine; pr OPEN 43; commit "$HEAD" "$P0,$LINK" "$BOT" "noreply@github.com" "$MSG_HEAD"
run; expect_stop "the head's COMMITTER is not the bot (the web 'Update branch' button): left alone" "left alone"
reset; pristine; pr OPEN 43; commit "$HEAD" "$P0,$LINK" "$BOT" "$BOT" "${MSG_HEAD//Orca-Custom-Patch: upstream-sync/}"
run; expect_stop "a head without the Orca-Custom-Patch trailer: left alone" "left alone"
reset; pristine; pr OPEN 43; commit "$HEAD" "$P0,$LINK" "$BOT" "$BOT" "${MSG_HEAD//$UP/9999999999999999999999999999999999999999}"
run; expect_stop "a head that merged a different upstream commit: left alone" "left alone"
reset; pristine; pr OPEN 43; commit "$HEAD" "$P0" "$BOT" "$BOT" "$MSG_HEAD"
run; expect_stop "a head with one parent: left alone" "left alone"
reset; pristine; pr OPEN 43; commit "$HEAD" "$P0,$LINK,$OLD" "$BOT" "$BOT" "$MSG_HEAD"
run; expect_stop "a head with three parents (an octopus someone made): left alone" "left alone"
reset; pristine; pr OPEN 43; commit "$LINK" "$UP" "$BOT" "$BOT" "$MSG_LINK"
run; expect_stop "a link commit with one parent: left alone" "second parent"
reset; pristine; pr OPEN 43; commit "$HEAD" "$P0,$LINK" "$BOT" "$BOT" "${MSG_HEAD/Merge upstream v1.4.258 into custom/Some other subject}"
run; expect_stop "a head whose subject is not 'Merge upstream ...': left alone" "left alone"
reset; pristine; pr OPEN 43; commit "$LINK" "$UP,$OLD" "$BOT" "$BOT" "Some other subject"
run; expect_stop "a link commit whose subject is not 'Link upstream ...': left alone" "second parent"
reset; pristine; pr OPEN 43; commit "$LINK" "$OLD,$UP" "$BOT" "$BOT" "$MSG_LINK"
run; expect_stop "a link commit whose first parent is not the upstream commit: left alone" "second parent"
reset; pristine; pr OPEN 43; commit "$LINK" "$UP,$OLD" "$HUMAN" "$HUMAN" "$MSG_LINK"
run; expect_stop "a link commit made by a person: left alone" "second parent"
reset; pristine; pr OPEN 43 balakumardev
run; expect_stop "a PR a person opened is left alone" "not opened by the automation"
reset; pristine; pr OPEN 43 app/github-actions custom false "$HEAD" true; : > "$FIX/branch-exists"
run; expect_replace "a failed DRAFT nobody touched is continued at once (no minimum age, no title rule)" 43
reads_only "detect makes no write call for a failed draft either"
# A fork's PR that happens to use the branch name `sync/<tag>` comes back from `gh pr list --head` too. It is not our PR and does not
# hold our branch, so it must neither stop the search nor count as a second open PR or an attempt.
reset; pristine; pr OPEN 43 app/github-actions custom true
run
if [ "$d_rc" = 0 ] && [ "$(out_of proceed)" = true ] && [ -z "$(out_of replace_pr)" ] && [ "$(out_of orphan_branch)" = false ]; then ok "an open PR from a FORK with the same branch name is ignored: the tag is synced, nothing replaced"; else bad "fork open: rc=$d_rc out=[$d_out]"; fi
reset; pristine; pr MERGED 40 balakumardev custom true
run
if [ "$d_rc" = 0 ] && [ "$(out_of proceed)" = true ]; then ok "a MERGED PR from a fork with the same branch name does not say custom/BASE moved on"; else bad "fork merged: rc=$d_rc out=[$d_out]"; fi
reset; pristine; pr CLOSED 41 balakumardev custom true; comments 41 balakumardev "no thanks"
run
if [ "$d_rc" = 0 ] && [ "$(out_of proceed)" = true ]; then ok "a CLOSED PR from a fork (a stranger's 'no') does not stop the search"; else bad "fork closed: rc=$d_rc out=[$d_out]"; fi
reset; pristine; pr OPEN 43; pr OPEN 44 balakumardev custom true; : > "$FIX/branch-exists"
run; expect_replace "our stale PR next to a fork's PR of the same branch name: ours is replaced (the fork's is not a second open PR)" 43
reset; pristine; closed_by_us 41; closed_by_us 42; closed_by_us 45; pr OPEN 43; pr CLOSED 47 balakumardev custom true; : > "$FIX/branch-exists"
run; expect_replace "a fork's closed PR is not an automation closure either: only our own three are counted (candidate 4)" 43 4
reset; pristine; pr OPEN 43 app/github-actions main
run; expect_stop "a PR against another base is left alone" "base is main"
reset; pristine; pr OPEN 43; echo '{"status":"diverged"}' > "$FIX/compare.json"
run; expect_stop "a first parent that is not an ancestor of custom (compare says diverged) is left alone" "compare says 'diverged'"
reset; pristine; pr OPEN 43; echo '{"status":"behind"}' > "$FIX/compare.json"
run; expect_stop "compare says behind: left alone" "compare says 'behind'"
reset; pristine; pr OPEN 43; : > "$FIX/compare-fails"
run; expect_stop "a compare that fails is not a licence to close: left alone" "compare says 'unreadable'"
reset; pristine; pr OPEN 43; rm "$FIX/commit-$HEAD.json"
run; if [ "$d_rc" != 0 ] || [ "$(out_of proceed)" = false ]; then
  if [ -z "$(out_of replace_pr)" ]; then ok "an unreadable head commit never produces a replacement"; else bad "unreadable head: replace_pr=$(out_of replace_pr)"; fi
else bad "unreadable head: $d_out"; fi
reset; pristine; pr OPEN 43; pr OPEN 44
run; expect_stop "two open PRs for the branch are left for a person" "2 open PRs"

# ---- merged and closed PRs --------------------------------------------------------------------------------------------------
reset; pristine; pr MERGED 40
run; expect_stop "a merged PR stops the search" "PR #40 (MERGED) already exists"
reset; pristine; pr CLOSED 41; comments 41 "balakumardev" "no thanks"
run; expect_stop "a PR a person closed is a 'no': never replaced" "a person closed it"
reset; pristine; pr CLOSED 41; comments 41 "balakumardev" "$MARK"
run; expect_stop "the superseded marker written by a person does not count as the automation's" "a person closed it"
reset; pristine; pr CLOSED 41; comments 41 "github-actions[bot]" "$MARK" "balakumardev" "wait, I wanted this one"
run; expect_stop "a person's comment after the marker means a person is involved: stop" "a person closed it"
reset; pristine; pr CLOSED 41; run
expect_stop "a closed PR with no comment at all is a person's: stop" "a person closed it"
reset; pristine; closed_by_us 41; pr OPEN 43; : > "$FIX/branch-exists"
run; expect_replace "one earlier PR closed by the automation does not stop a stale open PR from being replaced" 43
reset; closed_by_us 41; : > "$FIX/branch-exists"
run
if [ "$d_rc" = 0 ] && [ "$(out_of proceed)" = true ] && [ -z "$(out_of replace_pr)" ] && [ "$(out_of orphan_branch)" = true ] && [ "$(out_of orphan_sha)" = "$BRANCH_TIP" ]; then ok "a PR closed by the automation and nothing open: sync again (the branch it left is an orphan, orphan_sha is the commit it holds)"; else bad "closed, none open: $d_out"; fi
eight() { local n; for n in 31 32 33 34 35 36 37; do closed_by_us "$n"; done; [ "${1:-8}" -lt 8 ] || closed_by_us 38; }
reset; pristine; eight 7; pr OPEN 43; : > "$FIX/branch-exists"
run; expect_replace "seven earlier candidates: the eighth is still allowed" 43 8
reset; pristine; eight; pr OPEN 43
run; expect_stop "eight candidates made: the open PR is left for a person" "cap 8"
reset; eight
run; expect_stop "eight PRs already closed as superseded and none open: do not sync again by itself" "cap 8"
reset; eight 7
run
if [ "$d_rc" = 0 ] && [ "$(out_of proceed)" = true ] && [ "$(out_of generation)" = 8 ]; then ok "seven closed and none open: sync again as candidate 8"; else bad "7 closed: $d_out"; fi
reset; pristine; closed_by_us 41; closed_by_us 42; pr CLOSED 46; comments 46 "balakumardev" "closing"
run; expect_stop "one closure by a person among the automation's: stop" "PR #46 (CLOSED)"

# ---- the budget travels in the description ---------------------------------------------------------------------------------
state() { printf '<!-- custom-sync:state generation=%s stale=%s score=%s -->' "$1" "$2" "$3"; }
budget() { printf '%s|%s|%s' "$(out_of generation)" "$(out_of prev_stale)" "$(out_of prev_score)"; }
expect_budget() { if [ "$d_rc" = 0 ] && [ "$(out_of replace_pr)" = 43 ] && [ "$(budget)" = "$2" ]; then ok "$1"; else bad "$1: rc=$d_rc budget=[$(budget)] out=[$d_out]"; fi; }
reset; pristine; pr OPEN 43; body 43 $'Sync.\n\n'"$(state 3 1 41)"$'\n'; : > "$FIX/branch-exists"
run; expect_budget "the state marker gives the next candidate number and the progress counts" "4|1|41"
reset; pristine; pr OPEN 43; body 43 "$(state 7 2 9)"$'\nmore text\n'"$(state 2 0 1000000003)"; : > "$FIX/branch-exists"
run; expect_budget "the last marker line wins, an unresolved score included" "3|0|1000000003"
reset; pristine; pr OPEN 43; body 43 $'Sync.\r\n'"$(state 3 1 41)"$'\r\n'; : > "$FIX/branch-exists"
run; expect_budget "a description with CRLF line ends is read" "4|1|41"
reset; pristine; pr OPEN 43; body 43 "text $(state 7 2 9)"$'\n<!-- custom-sync:state generation=7 stale=2 score=x -->\n<!-- custom-sync:state generation=9999 stale=0 score=1 -->'; : > "$FIX/branch-exists"
run; expect_budget "a line that is not exactly a marker is ignored" "2|0|"
reset; pristine; pr OPEN 43; body 43 "$(state 3 3 41)"
run; expect_stop "three candidates in a row without progress: given up" "made no progress"
reset; pristine; pr OPEN 43; body 43 "$(state 8 0 41)"
run; expect_stop "the marker says this is candidate 8: given up" "cap 8"

# ---- older sync PRs are still listed for open-pr.sh to retire --------------------------------------------------------------
reset; pristine; pr OPEN 43; : > "$FIX/branch-exists"
jq -n '[{number: 30, headRefName: "sync/v1.0.1", author: {login: "app/github-actions"}, isCrossRepository: false},
        {number: 31, headRefName: "sync/v1.0.2", author: {login: "balakumardev"}, isCrossRepository: false},
        {number: 43, headRefName: "sync/v1.4.258", author: {login: "app/github-actions"}, isCrossRepository: false},
        {number: 50, headRefName: "sync/v1.4.260", author: {login: "app/github-actions"}, isCrossRepository: false}]' > "$FIX/prs-open.json"
run
if [ "$(out_of supersede)" = "[30]" ] && [ "$(out_of replace_pr)" = 43 ]; then ok "older tags' PRs by the automation are still listed for retiring; the replaced PR, a person's PR and a NEWER tag's PR are not"; else bad "supersede=[$(out_of supersede)] out=[$d_out]"; fi

# ---- nothing a person touched is continued ---------------------------------------------------------------------------------
draft_pr() { pr OPEN 43 app/github-actions custom false "$HEAD" true; }
ev() { # NUMBER EVENT LOGIN(empty = no readable actor): one more event on the PR
  jq --arg e "$2" --arg l "$3" '. + [{event: $e, actor: (if $l == "" then null else {login: $l} end)}]' "$FIX/events-$1.json" > "$FIX/e.tmp" && mv "$FIX/e.tmp" "$FIX/events-$1.json"
}
# Any person's action, however small, makes it theirs.
reset; pristine; draft_pr; comments 43 "$BOTLOGIN" "Declined to merge" "balakumardev" "I am on this one"
run; expect_stop "a comment by a person (after the automation's own) keeps the PR" "balakumardev) commented on it"
reset; pristine; draft_pr; jq -n '[{user: null, body: "from a deleted account"}]' > "$FIX/comments-43.json"
run; expect_stop "a comment whose author cannot be read counts as a person's" "commented on it"
reset; pristine; draft_pr; jq -n '[{user: {login: "balakumardev"}, state: "COMMENTED"}]' > "$FIX/reviews-43.json"
run; expect_stop "a review by a person keeps the PR" "balakumardev) reviewed it"
reset; pristine; draft_pr; jq -n '[{user: {login: "balakumardev"}}]' > "$FIX/revcomments-43.json"
run; expect_stop "an inline review comment by a person keeps the PR" "left a review comment on it"
reset; pristine; draft_pr; ev 43 labeled balakumardev
run; expect_stop "a label added by a person keeps the PR" "changed its labels"
reset; pristine; draft_pr; ev 43 unlabeled balakumardev
run; expect_stop "a label removed by a person keeps the PR" "changed its labels"
reset; pristine; draft_pr; ev 43 renamed balakumardev
run; expect_stop "a title edit by a person keeps the PR (it would also fail the exact-title rule if the edit stuck)" "edited its title"
reset; pristine; draft_pr; ev 43 convert_to_draft balakumardev
run; expect_stop "a person turning it back into a draft keeps it (a person's draft)" "turned it back into a draft"
reset; pristine; draft_pr; ev 43 ready_for_review balakumardev; ev 43 convert_to_draft balakumardev
run; expect_stop "ready for review, then back to draft, by a person: kept" "marked it ready for review"
reset; pristine; draft_pr; ev 43 head_ref_force_pushed balakumardev
run; expect_stop "a force push by a person keeps the PR (even if the head looks like ours again)" "acted on it (head_ref_force_pushed)"
reset; pristine; draft_pr; ev 43 assigned ""
run; expect_stop "an event whose actor cannot be read counts as a person's" "unknown"
reset; pristine; draft_pr; ev 43 convert_to_draft "$BOTLOGIN"; ev 43 labeled "app/github-actions"
run; if [ "$d_rc" = 0 ] && [ "$(out_of proceed)" = true ] && [ "$(out_of replace_pr)" = 43 ]; then ok "events by the automation under either spelling of its login (the adopt path turns a PR back into a draft itself) do not count"; else bad "bot events: $d_out"; fi

# A list that cannot be read is never read as "empty".
reset; pristine; draft_pr; rm "$FIX/events-43.json"
run; expect_stop "the event history cannot be read: left alone" "event history could not be read"
reset; pristine; draft_pr; rm "$FIX/comments-43.json"
run; expect_stop "the comments cannot be read: left alone" "comments could not be read"
reset; pristine; draft_pr; rm "$FIX/reviews-43.json"
run; expect_stop "the reviews cannot be read: left alone" "reviews could not be read"
reset; pristine; draft_pr; rm "$FIX/revcomments-43.json"
run; expect_stop "the inline review comments cannot be read: left alone" "inline review comments could not be read"
reset; pristine; draft_pr; rm "$FIX/view-43.json"
run; expect_stop "the description cannot be read: left alone" "description could not be read"

reset; pristine; pr OPEN 43; ev 43 labeled balakumardev
run; expect_stop "a label added by a person keeps a READY PR too" "changed its labels"

# A key leak is for a person to rotate and decide, never retried by itself.
reset; pristine; draft_pr
# shellcheck disable=SC2016 # the backticks are markdown, not a command substitution
body 43 $'> [!CAUTION]\n> **The agent output contained the API key; its edits were discarded. Rotate OCGO_API_KEY.**\n> - Round 1: `a.ts`\n\n**Merge with a MERGE COMMIT**'
run; expect_stop "a PR with a key-leak banner is left for a person to rotate the key" "key-leak warning"

# The rest of the safety list holds for a draft as well.
reset; pristine; draft_pr; commit "$HEAD" "$P0,$LINK" "$HUMAN" "$HUMAN" $'Merge remote-tracking branch \'origin/custom\' into sync/v1.4.258\n'
run; expect_stop "a draft whose head a person made is left alone" "not the merge commit this automation made"
reset; pristine; draft_pr; echo '{"status":"diverged"}' > "$FIX/compare.json"
run; expect_stop "a draft whose first parent is not an ancestor of custom is left alone" "compare says 'diverged'"

# ---- an older release with a continuable PR goes before a newer one --------------------------------------------------------
open_list() { jq -n --arg t "$1" --arg l "${2:-app/github-actions}" --argjson x "${3:-false}" '[{number: 43, headRefName: ("sync/" + $t), author: {login: $l}, isCrossRepository: $x}]' > "$FIX/prs-open.json"; }
newer() { reset; pristine; releases v1.4.258 v1.4.260; pr OPEN 43; open_list v1.4.258; : > "$FIX/branch-exists"; }
newer; run ""
if [ "$(out_of proceed)" = true ] && [ "$(out_of tag)" = v1.4.258 ] && [ "$(out_of replace_pr)" = 43 ] && [ "$(out_of supersede)" = "[]" ]; then ok "an older release with a continuable PR is finished before the newer one"; else bad "finish first: $d_out"; fi
newest_instead() { # NAME SUPERSEDE
  if [ "$d_rc" = 0 ] && [ "$(out_of proceed)" = true ] && [ "$(out_of tag)" = v1.4.260 ] && [ -z "$(out_of replace_pr)" ] && [ "$(out_of supersede)" = "$2" ]; then ok "$1"; else bad "$1: rc=$d_rc out=[$d_out]"; fi
}
newer; body 43 "$(state 3 3 41)"; run ""; newest_instead "the older PR is out of budget: the newest release from scratch, which retires it" "[43]"
newer; comments 43 balakumardev "mine"; run ""; newest_instead "a person is on the older PR: the newest release (open-pr retires the older one as before)" "[43]"
newer; open_list v1.4.258 balakumardev; run ""; newest_instead "a person's open PR is no reason to finish the older release" "[]"
newer; open_list v1.4.258 app/github-actions true; run ""; newest_instead "a fork's open PR is no reason either" "[]"
newer; open_list v0.9.0; run ""; newest_instead "a PR of a tag that custom/BASE has passed is not finished" "[43]"

# ---- a rehearsal is untouched ----------------------------------------------------------------------------------------------
reset; pristine; pr OPEN 43; : > "$FIX/branch-exists"
run v1.4.258 test/rehearsal-base
if [ "$d_rc" = 0 ] && [ "$(out_of proceed)" = true ] && [ "$(out_of is_test)" = true ] && [ -z "$(out_of replace_pr)" ] && [ "$(out_of supersede)" = "[]" ] && ! grep -q '^pr ' "$tmp/gh.log"; then
  ok "a rehearsal (throwaway base branch) makes no pull-request lookup and replaces nothing"
else bad "rehearsal: rc=$d_rc out=[$d_out] log=[$(cat "$tmp/gh.log")]"; fi
reset; pristine; pr OPEN 43
run "$UP"
if [ "$d_rc" = 0 ] && [ "$(out_of is_test)" = true ] && [ -z "$(out_of replace_pr)" ] && ! grep -q '^pr ' "$tmp/gh.log"; then ok "a bare sha as ref is a rehearsal: no pull-request lookup, nothing replaced"; else bad "sha rehearsal: $d_out"; fi

exit "$([ "$fails" -eq 0 ] && echo 0 || echo 1)"
