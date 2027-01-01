#!/usr/bin/env bash
# What to do about an existing pull request for the sync branch of a release tag. Source it after lib.sh. gh and jq only, and it
# never writes anything: detect-release.sh asks it, open-pr.sh (which does the closing) asks again right before it acts.
#
# A sync finishes by itself: a sync PR that did not land (red gates, unresolved files, custom moved while it ran) is CONTINUED by the
# next run, from its head (resume-candidate.sh), and then closed with a marker comment and replaced by the new candidate on the same
# branch name sync/<tag>. custom-sync dispatches that next run itself (land-sync-pr.sh); the cron is the backstop.
#
# SAFETY: every one of these must hold, otherwise the PR is left alone and the reason is said.
#   - The PR is OPEN, from this repository, against custom, opened by the automation and the only open PR for the branch. PRs of a
#     FORK that happen to use the same branch name are not ours: `gh pr list --head <name>` returns them too, and they are dropped
#     before anything is counted.
#   - Nobody but the automation acted on it: the issue events (labeled, renamed, convert_to_draft, ready_for_review, reviews
#     requested, ...), the issue comments, the reviews and the inline review comments carry no login other than the automation's. Any
#     event of a person counts, however small; an author that cannot be read counts as a person; a read that fails leaves the PR
#     alone. A person keeps a sync PR by commenting on it, changing its title or labels, reviewing it or pushing to it. Editing only
#     its DESCRIPTION is not noticed: it creates no event.
#   - Its description carries no key-leak banner (`> [!CAUTION]`, pr-body-key-leaks.mjs): a person has to rotate OCGO_API_KEY.
#   - Its head commit is untouched automation output: the merge commit sync-merge.sh made for THIS upstream commit (author and
#     committer are the automation, `Orca-Custom-Patch: upstream-sync`, `Upstream commit: <sha>`), whose second parent is the link
#     commit on top of that upstream commit. A commit a person pushes (a fix, "Update branch", a merge of custom) becomes the new
#     head and fails this. Why the head and not "every commit of the PR is by the automation": the PR also carries every upstream
#     commit between the two release tags (written by upstream's people), upstream's own release commit has the SAME identity as
#     ours (its release bot is github-actions too), and GitHub lists at most 250 commits of a PR; such a scan always refuses or
#     proves nothing. The two commits are read through `git/commits/<sha>` (what land-sync-pr.sh reads too), NEVER `commits/<sha>`:
#     that one computes the commit's files and stats against its first parent, and for a sync merge that is the whole upstream delta
#     (26606 files on v1.4.265), which is slow or times out, and a read that fails leaves the PR alone for ever. Fields are top-level.
#   - custom's tip is the commit the candidate was merged onto, or ahead of it.
#   - The budget is not spent: a tag gets at most SYNC_MAX_GENERATIONS candidates, and none after SYNC_MAX_STALE candidates in a row
#     whose score (round_score, lower is better) did not improve on the one before. Both counts travel in a hidden marker line at the
#     end of the PR description (sync_state_marker, written by open-pr.sh).
#   - A PR closed any other way than with the marker comment is a person's "no" and stops the search.
#
# classify_sync_prs REPO BRANCH BASE_BRANCH BASE_SHA UPSTREAM_SHA sets, for the caller:
#   SYNC_PR_STOP           reason to stop (empty: go on)
#   SYNC_PR_REPLACE        number of the PR to continue and replace (empty: none), SYNC_PR_REPLACE_HEAD its head sha
#   SYNC_PR_GENERATION     which candidate of this tag the run would make (1 for a first sync)
#   SYNC_PR_STALE, SYNC_PR_SCORE  the replaced candidate's count of candidates without progress, and its score (may be empty)

# shellcheck disable=SC2034 # the SYNC_PR_* variables are the results the sourcing script reads
SUPERSEDED_MARKER='<!-- custom-sync:superseded -->'
SYNC_MAX_GENERATIONS=8
SYNC_MAX_STALE=3
SYNC_PR_WHY=""
SYNC_PR_FIRST_PARENT=""

# The comment that closes a replaced PR: visible text plus the marker that later runs count by. superseded_comment GENERATION
superseded_comment() {
  printf 'superseded: the sync of this tag continues from this candidate in a new PR (candidate %s of at most %s).\n\n%s\n' \
    "$1" "$SYNC_MAX_GENERATIONS" "$SUPERSEDED_MARKER"
}

# The state line open-pr.sh appends to a sync PR description. sync_state_marker GENERATION STALE SCORE
sync_state_marker() { printf '<!-- custom-sync:state generation=%s stale=%s score=%s -->\n' "$1" "$2" "$3"; }

# read_sync_state BODY: SYNC_PR_GENERATION, SYNC_PR_STALE, SYNC_PR_SCORE from the LAST marker line (1, 0, empty without one). The
# description is data: only a whole line of digits in the exact form counts.
read_sync_state() {
  local line
  SYNC_PR_GENERATION=1 SYNC_PR_STALE=0 SYNC_PR_SCORE=""
  line="$(tr -d '\r' <<<"$1" | grep -E '^<!-- custom-sync:state generation=[0-9]{1,3} stale=[0-9]{1,3} score=[0-9]{1,10} -->$' | tail -n 1 || true)"
  [[ "$line" =~ generation=([0-9]+)\ stale=([0-9]+)\ score=([0-9]+) ]] || return 0
  SYNC_PR_GENERATION=$((10#${BASH_REMATCH[1]}))
  SYNC_PR_STALE=$((10#${BASH_REMATCH[2]}))
  SYNC_PR_SCORE=$((10#${BASH_REMATCH[3]}))
}

# pr_closed_by_us REPO NUMBER: the LAST comment of the PR is the automation's superseded comment. Any doubt (an API error, no
# comment, a person's comment after it) is "no", which keeps the search stopped.
pr_closed_by_us() {
  local last
  last="$(gh api "repos/$1/issues/$2/comments?per_page=100" --paginate --jq '.[] | {login: .user.login, body: .body}' | jq -s 'last // empty')" || return 1
  [ -n "$last" ] || return 1
  jq -e --arg re "$AUTOMATION_LOGIN_RE" --arg m "$SUPERSEDED_MARKER" \
    '((.login // "") | test($re)) and ((.body // "") | contains($m))' <<<"$last" >/dev/null
}

# head_is_untouched REPO HEAD_SHA UPSTREAM_SHA: the head is the automation's own merge for UPSTREAM_SHA, with nothing on top.
# On success SYNC_PR_FIRST_PARENT is the custom tip the sync started from; on failure SYNC_PR_WHY says why.
head_is_untouched() {
  local repo="$1" head="$2" up="$3" m link lk
  SYNC_PR_FIRST_PARENT="" SYNC_PR_WHY=""
  m="$(gh api "repos/$repo/git/commits/$head")" || { SYNC_PR_WHY="its head commit ${head:0:10} could not be read"; return 1; }
  if ! jq -e --arg e "$AUTOMATION_EMAIL" --arg u "$up" '
       (.message | split("\n")) as $lines
       | (.parents | length) == 2
         and .author.email == $e and .committer.email == $e
         and ($lines[0] | startswith("Merge upstream "))
         and ($lines | any(.[]; . == "Orca-Custom-Patch: upstream-sync"))
         and ($lines | any(.[]; startswith("Upstream commit: " + $u + " ")))' <<<"$m" >/dev/null; then
    SYNC_PR_WHY="its head commit ${head:0:10} is not the merge commit this automation made for upstream ${up:0:10} (a person pushed to the branch, or it holds another upstream commit)"
    return 1
  fi
  link="$(jq -r '.parents[1].sha' <<<"$m")"
  lk="$(gh api "repos/$repo/git/commits/$link")" || { SYNC_PR_WHY="the link commit ${link:0:10} under its head could not be read"; return 1; }
  if ! jq -e --arg e "$AUTOMATION_EMAIL" --arg u "$up" \
       '(.parents | length) == 2 and .parents[0].sha == $u and .author.email == $e and .committer.email == $e
        and (.message | startswith("Link upstream "))' <<<"$lk" >/dev/null; then
    SYNC_PR_WHY="the second parent ${link:0:10} of its head is not the automation's link commit for upstream ${up:0:10}"
    return 1
  fi
  SYNC_PR_FIRST_PARENT="$(jq -r '.parents[0].sha' <<<"$m")"
}

# first_person API_PATH ITEM_JQ: the first list element of a GitHub list endpoint whose author is not the automation, as "<what>\t<who>";
# nothing when every element is the automation's. ITEM_JQ turns one element into {who, what}; an element without a readable login counts
# as a person (who is empty). Fails when the list cannot be read.
first_person() {
  gh api "$1?per_page=100" --paginate --jq ".[] | $2" \
    | jq -s -r --arg re "$AUTOMATION_LOGIN_RE" '[.[] | select((.who | test($re)) | not)] | first // empty | "\(.what)\t\(.who)"'
}

# only_the_automation_acted REPO NUMBER: 0 when no person acted on the PR; else 1 and SYNC_PR_WHY says what (or that a list could not be
# read: never a licence to replace). Events, comments, reviews and inline review comments are four lists because none of them has the
# others: a review comment is in no issue list, a rename is in no comment list. Text from outside is cut to plain characters before it
# is put in a reason (reasons end in step outputs and annotations).
only_the_automation_acted() {
  local repo="$1" n="$2" found what who
  SYNC_PR_WHY=""
  found="$(first_person "repos/$repo/issues/$n/events" '{who: (.actor.login // ""), what: .event}')" \
    || { SYNC_PR_WHY="its event history could not be read"; return 1; }
  if [ -n "$found" ]; then
    IFS=$'\t' read -r what who <<<"$found"
    what="$(printf '%s' "$what" | tr -cd 'A-Za-z0-9_ -')"; who="$(printf '%s' "$who" | tr -cd 'A-Za-z0-9_ -')"
    case "$what" in
      convert_to_draft) SYNC_PR_WHY="a person (${who:-unknown}) turned it back into a draft" ;;
      ready_for_review) SYNC_PR_WHY="a person (${who:-unknown}) marked it ready for review" ;;
      renamed) SYNC_PR_WHY="a person (${who:-unknown}) edited its title" ;;
      labeled | unlabeled) SYNC_PR_WHY="a person (${who:-unknown}) changed its labels" ;;
      *) SYNC_PR_WHY="a person (${who:-unknown}) acted on it ($what)" ;;
    esac
    return 1
  fi
  found="$(first_person "repos/$repo/issues/$n/comments" '{who: (.user.login // ""), what: "comment"}')" \
    || { SYNC_PR_WHY="its comments could not be read"; return 1; }
  if [ -n "$found" ]; then SYNC_PR_WHY="a person ($(printf '%s' "${found#*$'\t'}" | tr -cd 'A-Za-z0-9_ -')) commented on it"; return 1; fi
  found="$(first_person "repos/$repo/pulls/$n/reviews" '{who: (.user.login // ""), what: "review"}')" \
    || { SYNC_PR_WHY="its reviews could not be read"; return 1; }
  if [ -n "$found" ]; then SYNC_PR_WHY="a person ($(printf '%s' "${found#*$'\t'}" | tr -cd 'A-Za-z0-9_ -')) reviewed it"; return 1; fi
  found="$(first_person "repos/$repo/pulls/$n/comments" '{who: (.user.login // ""), what: "review comment"}')" \
    || { SYNC_PR_WHY="its inline review comments could not be read"; return 1; }
  if [ -n "$found" ]; then SYNC_PR_WHY="a person ($(printf '%s' "${found#*$'\t'}" | tr -cd 'A-Za-z0-9_ -')) left a review comment on it"; return 1; fi
  return 0
}

# pr_is_unattended REPO NUMBER: 0 when the PR carries no key-leak banner and no person acted on it; else 1 and SYNC_PR_WHY says why.
# SYNC_PR_BODY is its description. Every read that fails answers "no". The head commit is NOT judged here: head_is_untouched does that.
pr_is_unattended() {
  local repo="$1" n="$2"
  SYNC_PR_WHY="" SYNC_PR_BODY=""
  SYNC_PR_BODY="$(gh pr view "$n" --repo "$repo" --json body --jq '.body // ""')" || { SYNC_PR_WHY="its description could not be read"; return 1; }
  if [[ "$SYNC_PR_BODY" == *'[!CAUTION]'* ]]; then
    SYNC_PR_WHY="its description starts with a key-leak warning: a person must rotate OCGO_API_KEY and decide"
    return 1
  fi
  only_the_automation_acted "$repo" "$n" || return 1
}

# classify_sync_prs REPO BRANCH BASE_BRANCH BASE_SHA UPSTREAM_SHA: see the header.
classify_sync_prs() {
  local repo="$1" branch="$2" base_branch="$3" base_sha="$4" up="$5"
  local prs attempts=0 num n_open pr head rel next
  SYNC_PR_STOP="" SYNC_PR_REPLACE="" SYNC_PR_REPLACE_HEAD="" SYNC_PR_GENERATION=1 SYNC_PR_STALE=0 SYNC_PR_SCORE=""
  prs="$(gh pr list --repo "$repo" --state all --head "$branch" --limit 30 \
    --json number,state,headRefName,headRefOid,baseRefName,isCrossRepository,author \
    | jq -c '[.[] | select(.isCrossRepository != true)]')"
  [ "$(jq 'length' <<<"$prs")" -gt 0 ] || return 0

  # A merged PR means custom/BASE moved on.
  num="$(jq -r '[.[] | select(.state == "MERGED") | .number] | first // empty' <<<"$prs")"
  if [ -n "$num" ]; then SYNC_PR_STOP="PR #$num (MERGED) already exists for $branch"; return 0; fi

  # Closed PRs: only the ones this automation closed as superseded count; any other closed PR is a person's "no".
  for num in $(jq -r '.[] | select(.state == "CLOSED") | .number' <<<"$prs"); do
    if pr_closed_by_us "$repo" "$num"; then
      attempts=$((attempts + 1))
    else
      SYNC_PR_STOP="PR #$num (CLOSED) already exists for $branch; its last comment is not the automation's superseded marker, so a person closed it and it is never reopened or replaced"
      return 0
    fi
  done

  n_open="$(jq '[.[] | select(.state == "OPEN")] | length' <<<"$prs")"
  if [ "$n_open" -gt 1 ]; then
    SYNC_PR_STOP="$n_open open PRs ($(jq -r '[.[] | select(.state == "OPEN") | "#\(.number)"] | join(", ")' <<<"$prs")) already exist for $branch: left for a person"
    return 0
  fi

  if [ "$n_open" -eq 0 ]; then # only closed superseded PRs: a run ended between closing one and opening the next
    if [ "$attempts" -ge "$SYNC_MAX_GENERATIONS" ]; then
      SYNC_PR_STOP="$attempts earlier PRs for $branch were already closed as superseded (cap $SYNC_MAX_GENERATIONS): not syncing it again by itself"
    fi
    SYNC_PR_GENERATION=$((attempts + 1))
    return 0
  fi

  pr="$(jq -c '[.[] | select(.state == "OPEN")] | first' <<<"$prs")"
  num="$(jq -r '.number' <<<"$pr")"
  head="$(jq -r '.headRefOid' <<<"$pr")"
  SYNC_PR_STOP="PR #$num (OPEN) already exists for $branch"
  if [ "$base_branch" != custom ]; then SYNC_PR_STOP+=" (left alone: the base branch is $base_branch, not custom)"; return 0; fi
  if [ "$(jq -r '.isCrossRepository' <<<"$pr")" != false ]; then SYNC_PR_STOP+=" (left alone: it does not say it comes from this repository)"; return 0; fi
  if [ "$(jq -r '.baseRefName' <<<"$pr")" != "$base_branch" ]; then SYNC_PR_STOP+=" (left alone: its base is $(jq -r '.baseRefName' <<<"$pr"), not $base_branch)"; return 0; fi
  if ! jq -e --arg re "$AUTOMATION_LOGIN_RE" '(.author.login // "") | test($re)' <<<"$pr" >/dev/null; then
    SYNC_PR_STOP+=" (left alone: it was not opened by the automation)"; return 0
  fi
  if ! pr_is_unattended "$repo" "$num"; then SYNC_PR_STOP+=" (left alone: $SYNC_PR_WHY)"; return 0; fi
  if ! head_is_untouched "$repo" "$head" "$up"; then SYNC_PR_STOP+=" (left alone: $SYNC_PR_WHY)"; return 0; fi
  if [ "$SYNC_PR_FIRST_PARENT" != "$base_sha" ]; then
    rel="$(gh api "repos/$repo/compare/$SYNC_PR_FIRST_PARENT...$base_sha" --jq '.status')" || rel="unreadable"
    if [ "$rel" != ahead ]; then
      SYNC_PR_STOP+=" (left alone: could not show that $base_branch moved on from ${SYNC_PR_FIRST_PARENT:0:10}; compare says '$rel')"; return 0
    fi
  fi
  read_sync_state "$SYNC_PR_BODY"
  if [ "$SYNC_PR_STALE" -ge "$SYNC_MAX_STALE" ]; then
    SYNC_PR_STOP+=" (given up: $SYNC_PR_STALE candidates in a row made no progress; left for a person or a newer release)"; return 0
  fi
  next=$((SYNC_PR_GENERATION > attempts ? SYNC_PR_GENERATION : attempts))
  if [ "$next" -ge "$SYNC_MAX_GENERATIONS" ]; then
    SYNC_PR_STOP+=" (given up: $next candidates made, cap $SYNC_MAX_GENERATIONS; left for a person or a newer release)"; return 0
  fi
  SYNC_PR_STOP=""
  SYNC_PR_REPLACE="$num"
  SYNC_PR_REPLACE_HEAD="$head"
  SYNC_PR_GENERATION=$((next + 1))
  log "PR #$num for $branch did not land and is untouched: it will be continued (candidate $SYNC_PR_GENERATION of at most $SYNC_MAX_GENERATIONS)"
}
