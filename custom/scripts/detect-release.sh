#!/usr/bin/env bash
# Decide whether this run should raise a sync PR, and for which upstream commit.
#
# Needs: gh, jq. Env: GH_TOKEN, GITHUB_REPOSITORY, INPUT_REF (optional), INPUT_BASE_BRANCH (optional), GITHUB_EVENT_NAME and
# GITHUB_RUN_ID (set by Actions; the spend cap of scheduled runs, sync-spend-cap.sh).
# Writes step outputs (see the gh_out calls); exits 0 even when there is nothing to do or the spend cap pauses the sync.
#
# Release selection: the HIGHEST semver among stable desktop releases (tag regex in lib.sh, not draft,
# not prerelease), not the newest published. Upstream tags are not ancestors of each other (every
# release is `main` plus a few release-only commits), so publication order says nothing about which
# tag contains which, while a higher version number always means a later cut.
#
# An existing PR for sync/<tag> ends the search (a merged one means custom/BASE moved on, one a person closed or touched means "no")
# UNLESS it is the automation's own, untouched and unmerged: then this run CONTINUES it (outputs replace_pr, replace_head; generation,
# prev_stale, prev_score count the budget; orphan_branch and orphan_sha: the commit the branch held). resume-candidate.sh lays its
# tree over the new merge where that is safe, and open-pr.sh re-checks and replaces it. The rules and the budget are in stale-sync-pr.sh.
# FINISH FIRST: while an older release (still newer than custom/BASE) has such a PR within budget, it is the target, not a newer one.
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
# shellcheck source=stale-sync-pr.sh
. "$(dirname "$0")/stale-sync-pr.sh"
# shellcheck source=sync-spend-cap.sh
. "$(dirname "$0")/sync-spend-cap.sh"

REPO="${GITHUB_REPOSITORY:?}"
BASE_BRANCH="${INPUT_BASE_BRANCH:-custom}"
REF="${INPUT_REF:-}"

valid_ref "$BASE_BRANCH" || die "base_branch is not a plain branch name"
[ -z "$REF" ] || valid_ref "$REF" || die "ref is not a plain ref name or sha"

stop() {
  log "Nothing to do: $1"
  gh_out proceed false
  gh_out reason "$1"
  exit 0
}

BASE_SHA="$(gh api "repos/$REPO/git/ref/heads/$BASE_BRANCH" --jq .object.sha 2>/dev/null)" \
  || die "base branch '$BASE_BRANCH' does not exist in $REPO"
BASE_TAG="$(gh api "repos/$REPO/contents/custom/BASE?ref=$BASE_SHA" --jq .content 2>/dev/null | base64 -d | tr -d '[:space:]')" \
  || die "custom/BASE is missing on $BASE_BRANCH"
[[ "$BASE_TAG" =~ $TAG_RE ]] || die "custom/BASE does not hold a release tag (got '$BASE_TAG')"

IS_TEST=false
TAG_IS_RELEASE=false
REPLACE_PR=""
REPLACE_HEAD=""
GENERATION=1
PREV_STALE=0
PREV_SCORE=""
ORPHAN_SHA=""
if [ -z "$REF" ]; then
  releases="$(gh api "repos/$UPSTREAM_REPO/releases?per_page=100")"
  TAG="$(jq -r --arg re "$TAG_RE" '.[] | select(.draft == false and .prerelease == false) | .tag_name | select(test($re))' <<<"$releases" \
    | sed 's/^v//' | sort -V | tail -n 1)"
  [ -n "$TAG" ] || stop "no stable desktop release found in the newest 100 upstream releases"
  TAG="v$TAG"
  TAG_IS_RELEASE=true
  semver_gt "$TAG" "$BASE_TAG" || stop "$BASE_BRANCH is on $BASE_TAG; newest upstream release is $TAG"
  if [ "$BASE_BRANCH" = custom ]; then # finish what is started (see the header)
    started="$(gh pr list --repo "$REPO" --state open --base custom --limit 50 --json headRefName,author,isCrossRepository \
      | jq -r --arg re "$AUTOMATION_LOGIN_RE" '.[] | select(.isCrossRepository == false and ((.author.login // "") | test($re)))
          | .headRefName | select(test("^sync/v[0-9]+[.][0-9]+[.][0-9]+$")) | ltrimstr("sync/")' | sort -rV)"
    for old in $started; do
      semver_gt "$old" "$BASE_TAG" && semver_gt "$TAG" "$old" || continue
      old_sha="$(gh api "repos/$UPSTREAM_REPO/commits/$old" --jq .sha 2>/dev/null)" || continue
      classify_sync_prs "$REPO" "sync/$old" custom "$BASE_SHA" "$old_sha"
      if [ -z "$SYNC_PR_STOP" ] && [ -n "$SYNC_PR_REPLACE" ]; then
        log "finishing $old (PR #$SYNC_PR_REPLACE) before $TAG"
        TAG="$old"
        break
      fi
    done
  fi
else
  TAG="$REF"
  if [[ "$REF" =~ $TAG_RE ]]; then TAG_IS_RELEASE=true; fi
  # Only a stable release tag aimed at the real branch is a real PR; everything else is a rehearsal.
  if [ "$TAG_IS_RELEASE" != true ] || [ "$BASE_BRANCH" != "custom" ]; then IS_TEST=true; fi
  if [ "$IS_TEST" = false ]; then
    semver_gt "$TAG" "$BASE_TAG" || stop "$TAG is not newer than $BASE_TAG"
  fi
fi

# A bare commit sha reads better short in titles and branch names; the full sha is kept in upstream_sha. Only the label is
# shortened: the lookup below uses the ref as it was given, because a short sha need not resolve (a full one always does).
RESOLVE_REF="$TAG"
[[ ! "$TAG" =~ ^[0-9a-f]{40}$ ]] || TAG="${TAG:0:7}"

# A throwaway base branch is always a rehearsal, whatever ref was asked for.
[ "$BASE_BRANCH" = custom ] || IS_TEST=true

UPSTREAM_SHA="$(gh api "repos/$UPSTREAM_REPO/commits/$RESOLVE_REF" --jq .sha 2>/dev/null)" \
  || die "upstream ref '$RESOLVE_REF' does not resolve in $UPSTREAM_REPO"

if [ "$IS_TEST" = true ]; then
  slug="$(printf '%s' "$TAG" | tr -c 'A-Za-z0-9._-' '-' | sed 's/^-*//; s/-*$//')"
  LABEL="test-${slug}-${UPSTREAM_SHA:0:7}-${GITHUB_RUN_NUMBER:-0}"
  BRANCH="sync-test/$LABEL"
  TITLE="[test] Sync upstream $TAG (${UPSTREAM_SHA:0:7})"
  SUPERSEDE='[]'
  ORPHAN=false
  ORPHAN_SHA=""
else
  LABEL="$TAG"
  BRANCH="sync/$TAG"
  TITLE="Sync upstream $TAG"
  classify_sync_prs "$REPO" "$BRANCH" "$BASE_BRANCH" "$BASE_SHA" "$UPSTREAM_SHA"
  [ -z "$SYNC_PR_STOP" ] || stop "$SYNC_PR_STOP"
  REPLACE_PR="$SYNC_PR_REPLACE"
  REPLACE_HEAD="$SYNC_PR_REPLACE_HEAD"
  GENERATION="$SYNC_PR_GENERATION"
  PREV_STALE="$SYNC_PR_STALE"
  PREV_SCORE="$SYNC_PR_SCORE"
  # The branch may already exist: the head of the PR being replaced, or a leftover of an interrupted run with no PR. open-pr.sh
  # deletes it only while it still points at the commit seen here (orphan_sha), so a push or a PR that came in since is never lost.
  ORPHAN=false
  ORPHAN_SHA="$(branch_sha "$REPO" "$BRANCH")"
  [ -z "$ORPHAN_SHA" ] || ORPHAN=true
  # Open sync PRs for OLDER tags opened by this automation (bot author, same repo, same base). A newer tag's PR is left: this run
  # may be finishing an older one first.
  SUPERSEDE="$(gh pr list --repo "$REPO" --state open --base "$BASE_BRANCH" --limit 50 \
    --json number,headRefName,author,isCrossRepository \
    | jq -c --arg b "$BRANCH" --arg re "$AUTOMATION_LOGIN_RE" '
        def ver: ltrimstr("sync/v") | split(".") | map(tonumber? // 0);
        [.[] | select((.headRefName | startswith("sync/")) and .isCrossRepository == false
          and .headRefName != $b and (.author.login | test($re))
          and (((.headRefName | test("^sync/v[0-9]+[.][0-9]+[.][0-9]+$")) and (.headRefName | ver) > ($b | ver)) | not)) | .number]')"
fi

if [ "$TAG_IS_RELEASE" = true ]; then
  RELEASE_URL="https://github.com/$UPSTREAM_REPO/releases/tag/$TAG"
else
  RELEASE_URL="https://github.com/$UPSTREAM_REPO/commit/$UPSTREAM_SHA"
fi

# The spend cap (sync-spend-cap.sh): a SCHEDULED run that would sync does not start after 3 failed custom-sync runs in 24 h, or when that
# count cannot be read. Checked last, so the quiet stops above stay quiet; the stop is loud. A dispatch is never capped.
sync_spend_cap "$REPO"
if [ -n "$SYNC_CAP_STOP" ]; then
  printf '::warning title=custom-sync paused::%s. Read the failed runs, then dispatch custom-sync by hand to retry; scheduled syncs resume by themselves when the failures are older than 24 h.\n' "$SYNC_CAP_STOP" >&2
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then printf '%s\n' "$SYNC_CAP_SUMMARY" >>"$GITHUB_STEP_SUMMARY"; fi
  stop "$SYNC_CAP_STOP"
fi

log "Sync target: $TAG ($UPSTREAM_SHA) onto $BASE_BRANCH ($BASE_SHA, BASE $BASE_TAG), test=$IS_TEST, branch=$BRANCH"
gh_out proceed true
if [ -n "$REPLACE_PR" ]; then gh_out reason "sync $TAG onto $BASE_BRANCH, continuing PR #$REPLACE_PR (candidate $GENERATION of at most $SYNC_MAX_GENERATIONS)"
else gh_out reason "sync $TAG onto $BASE_BRANCH"; fi
gh_out is_test "$IS_TEST"
gh_out tag "$TAG"
gh_out tag_is_release "$TAG_IS_RELEASE"
gh_out label "$LABEL"
gh_out upstream_sha "$UPSTREAM_SHA"
gh_out base_branch "$BASE_BRANCH"
gh_out base_sha "$BASE_SHA"
gh_out base_tag "$BASE_TAG"
gh_out branch "$BRANCH"
gh_out title "$TITLE"
gh_out release_url "$RELEASE_URL"
gh_out supersede "$SUPERSEDE"
gh_out orphan_branch "$ORPHAN"
gh_out orphan_sha "$ORPHAN_SHA"
gh_out replace_pr "$REPLACE_PR"
gh_out replace_head "$REPLACE_HEAD"
gh_out generation "$GENERATION"
gh_out prev_stale "$PREV_STALE"
gh_out prev_score "$PREV_SCORE"
