#!/usr/bin/env bash
# Continue the previous candidate of a sync tag instead of starting from zero (stale-sync-pr.sh says when). Runs in the `merge` job
# after `sync-merge.sh start` (and `finish`): the fresh merge onto the CURRENT custom is the committed round 0, and this script lays the
# previous candidate's resolution over it and commits again with the same two parents, through `sync-merge.sh finish --repair`, so the
# marker check, the repair bookkeeping and the bundle are the repair rounds' own code. Run at the root of the checkout.
#
# The overlay is a 3-way merge of trees: base = the custom tip the previous run started from, ours = the previous head, theirs = the
# new custom tip. A file custom did not touch keeps the previous content (resolutions, repair edits, new and deleted files), a file
# custom changed is merged, and a conflict keeps its markers and is listed unresolved. Any failure leaves the fresh candidate as it
# was (a warning, and the run goes on from zero): a broken resume must never stop the sync.
#
# Env: SYNC_OUT (round-0, committed), RESUME_HEAD (previous head sha), RESUME_PR (its PR number, for the caveat)
# Outputs: resumed (true|false); with true also outcome and unresolved, which replace the merge job's.
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

: "${SYNC_OUT:?}" "${RESUME_HEAD:?}"
tools="$(cd "$(dirname "$0")" && pwd)"
facts="$SYNC_OUT/sync-facts.json"
fresh="$(facts_get .merge_sha)"; base_sha="$(facts_get .base_sha)"
upstream_sha="$(facts_get .upstream_sha)"; old_commit="$(facts_get .old_base_commit)"

work="$(mktemp -d)"
cp -a "$SYNC_OUT/." "$work/saved"
done_ok=false
fall_back() {
  [ "$done_ok" = false ] || return 0
  git reset -q --hard "$fresh"
  git clean -q -f -d
  cp -a "$work/saved/." "$SYNC_OUT/"
  warn "the previous candidate ${RESUME_HEAD:0:10} could not be continued (see above): this run syncs from zero"
  gh_out resumed false
  gh_out outcome "$(facts_get .outcome)"
  gh_out unresolved "$(facts_get .unresolved)"
  exit 0
}
trap fall_back EXIT

[[ "$RESUME_HEAD" =~ ^[0-9a-f]{40}$ ]] || die "RESUME_HEAD is not a commit sha"
[ "$(git rev-parse HEAD)" = "$fresh" ] || die "the fresh candidate is not checked out"
git cat-file -e "$RESUME_HEAD^{commit}" 2>/dev/null || git fetch -q --no-tags origin "$RESUME_HEAD"
prev_base="$(git rev-parse "$RESUME_HEAD^1")"
prev_link="$(git rev-parse "$RESUME_HEAD^2")"
[ "$(git rev-parse "$prev_link^1") $(git rev-parse "$prev_link^2")" = "$upstream_sha $old_commit" ] \
  || die "the previous candidate was merged from another upstream commit or another BASE tag"
git merge-base --is-ancestor "$prev_base" "$base_sha" || die "custom did not move forward from ${prev_base:0:10}"

rc=0
git -c merge.conflictStyle=zdiff3 -c merge.directoryRenames=false -c core.quotePath=false merge-tree --write-tree --no-messages \
  --name-only -X find-renames=30% --merge-base="$prev_base" "$RESUME_HEAD" "$base_sha" > "$work/merged" || rc=$?
[ "$rc" -le 1 ] || die "git merge-tree failed with exit $rc"
tree="$(sed -n 1p "$work/merged")"
sed -e 1d -e '/^$/d' "$work/merged" > "$work/conflicted"
git -c core.quotePath=false diff --name-only --no-renames "$prev_base" "$base_sha" > "$work/custom-changed"

# The files the previous candidate left unresolved: the lines of its sentinel file that name a file.
: > "$work/prev-unresolved"
while IFS= read -r p; do
  [ -n "$p" ] || continue
  if git cat-file -e "$RESUME_HEAD:$p" 2>/dev/null; then printf '%s\n' "$p" >> "$work/prev-unresolved"; fi
done < <(git show "$RESUME_HEAD:custom/UNRESOLVED-MERGE.txt" 2>/dev/null || true)

# Fork infrastructure, upstream CI, the lockfile and generated files are never carried: the fresh merge already has the right ones.
by_rule() { our_wins_path "$1" || foreign_ci_path "$1" || generated_path "$1" || [ "$1" = pnpm-lock.yaml ]; }
listed() { jq -e --arg p "$1" '.conflicts | any(.path == $p)' "$facts" >/dev/null; }
blob() { git rev-parse -q --verify "$1:$2" 2>/dev/null || true; } # REV PATH -> object id, empty when absent

: > "$work/carried"
while IFS= read -r p; do
  [ -n "$p" ] || continue
  if by_rule "$p"; then continue; fi
  # Unresolved before and changed by custom since: the fresh merge's markers are the better start.
  if grep -qxF -- "$p" "$work/prev-unresolved" && grep -qxF -- "$p" "$work/custom-changed"; then continue; fi
  # Neither the previous candidate nor upstream changed it: the fresh merge knows better (it repoints imports in custom's new code).
  if [ "$(blob "$RESUME_HEAD" "$p")" = "$(blob "$prev_base" "$p")" ] && [ "$(blob "$old_commit" "$p")" = "$(blob "$upstream_sha" "$p")" ] && ! listed "$p"; then continue; fi
  if git cat-file -e "$tree:$p" 2>/dev/null; then
    git checkout -q "$tree" -- "$p"
  elif listed "$p"; then
    git rm --sparse -q -f -- "$p"
  elif ! git cat-file -e "$upstream_sha:$p" 2>/dev/null; then
    printf '%s\n' "$DELETE_SENTINEL" > "$p" # a file of ours a repair round deleted: finish removes it, as it did then
  else
    continue
  fi
  printf '%s\n' "$p" >> "$work/carried"
done < <(git -c core.quotePath=false diff --name-only --no-renames "$fresh" "$tree")

# finish judges only the files the facts list as conflicted: what did not resolve here, now or before, must be in that list.
while IFS= read -r p; do
  [ -n "$p" ] || continue
  if by_rule "$p" || { [ ! -f "$p" ] && ! listed "$p"; }; then continue; fi
  kind=other
  if [ -f "$p" ] && has_markers "$p"; then kind=content; fi
  jq --arg p "$p" --arg k "$kind" --argjson h "$([ -f "$p" ] && count_markers "$p" || echo 0)" '
    if (.conflicts | any(.path == $p)) then .conflicts |= map(if .path == $p then .resolution = "unresolved" else . end)
    else .conflicts += [{path: $p, kind: $k, hunks: $h, resolution: "unresolved"}] end' "$facts" > "$work/facts" && cp "$work/facts" "$facts"
done < <(cat "$work/conflicted" "$work/prev-unresolved" | sort -u)

# What the previous candidate's repair rounds added or edited beyond the conflicts: in edit scope and gate scope again.
new_files=() upstream_edits=()
while IFS= read -r p; do
  [ -n "$p" ] && [ -e "$p" ] || continue
  if listed "$p"; then continue; fi
  if ! git cat-file -e "$upstream_sha:$p" 2>/dev/null && ! git cat-file -e "$base_sha:$p" 2>/dev/null; then new_files+=("$p")
  elif git cat-file -e "$upstream_sha:$p" 2>/dev/null && ! grep -qxF -- "$p" "$SYNC_OUT/our-files.txt"; then upstream_edits+=("$p")
  fi
done < "$work/carried"
json_list() { printf '%s\n' "$@" | jq -R -s -c 'split("\n") | map(select(length > 0))'; }
facts_set repair_new_files "$(json_list ${new_files[@]+"${new_files[@]}"})"
facts_set repair_upstream_edits "$(json_list ${upstream_edits[@]+"${upstream_edits[@]}"})"
{ cat "$SYNC_OUT/our-files.txt"; while IFS= read -r p; do if [ -e "$p" ]; then printf '%s\n' "$p"; fi; done < "$work/carried"; } \
  | LC_ALL=C sort -u > "$work/our-files.txt"
cp "$work/our-files.txt" "$SYNC_OUT/our-files.txt"
[ -z "$(git diff --name-only HEAD -- package.json ':(glob)**/package.json')" ] || facts_set lockfile_pending true

bash "$tools/sync-merge.sh" finish --repair

unresolved="$(facts_get .unresolved)"
outcome=scripted
if [ "$unresolved" = true ]; then outcome=conflicts
elif [ "$(facts_get '.outcome == "clean" and (.conflicts | length) == 0')" = true ]; then outcome=clean
fi
carried="$(wc -l < "$work/carried" | tr -d ' ')"
facts_set outcome "\"$outcome\""
facts_set resumed "$(jq -n -c --arg head "$RESUME_HEAD" --arg pr "${RESUME_PR:-}" --argjson files "$carried" '{pr: $pr, head: $head, files: $files}')"
facts_set caveats "$(jq -c --arg c "This candidate continues PR #${RESUME_PR:-?} (head ${RESUME_HEAD:0:10}): $carried file(s) of its resolution were carried onto the current custom." '.caveats + [$c]' "$facts")"
done_ok=true
gh_out resumed true
gh_out outcome "$outcome"
gh_out unresolved "$unresolved"
log "continued ${RESUME_HEAD:0:10}: $carried file(s) carried, outcome $outcome"
