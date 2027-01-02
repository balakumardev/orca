#!/usr/bin/env bash
# Continue the previous candidate of a sync tag instead of starting from zero (stale-sync-pr.sh says when). Runs in the `merge` job
# after `sync-merge.sh start` (and `finish`): the fresh merge onto the CURRENT custom is the committed round 0, and this script lays the
# previous head's tree over it and commits again with the same two parents, through `sync-merge.sh finish --repair`, so the marker
# check, the repair bookkeeping and the bundle are the repair rounds' own code. Run at the root of the checkout.
#
# The tree is the previous head's. For what custom changed since the previous run started (our-wins paths: always the fresh merge's):
#   (a) upstream did not touch it between the two tags and the previous candidate did not touch it: the fresh merge's version, which
#       is custom's new one with the script's import repoints;
#   (b) custom modified a file that the previous candidate also has, present at both tags or at neither: `git merge-file` (base =
#       custom before, ours = previous head, theirs = custom now); a conflict stays open;
#   (c) anything else, and any package.json or pnpm-lock.yaml: no resume.
# No resume, like any failure, leaves the fresh candidate as it was (a warning; the run goes on from zero): it must never stop the sync.
# What the previous candidate left open stays open.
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

# The files the previous candidate left unresolved: the lines of its sentinel file that name a file of any side (it may have none).
: > "$work/open"
while IFS= read -r p; do
  [ -n "$p" ] || continue
  for rev in "$RESUME_HEAD" "$prev_base" "$base_sha" "$upstream_sha"; do
    if git cat-file -e "$rev:$p" 2>/dev/null; then printf '%s\n' "$p" >> "$work/open"; break; fi
  done
done < <(git show "$RESUME_HEAD:custom/UNRESOLVED-MERGE.txt" 2>/dev/null || true)

listed() { jq -e --arg p "$1" '.conflicts | any(.path == $p)' "$facts" >/dev/null; }
entry() { git ls-tree "$1" -- "$2" | cut -f1; } # REV PATH -> "mode type id", empty when absent
take() { # REV PATH: the file as REV has it, or gone
  if git cat-file -e "$1:$2" 2>/dev/null; then git checkout -q "$1" -- "$2"; else git rm --sparse -q -f --ignore-unmatch -- "$2"; fi
}
merge_custom_change() { # PATH: rule (b)
  local rc=0
  git cat-file blob "$prev_base:$1" > "$work/base"
  git cat-file blob "$base_sha:$1" > "$work/theirs"
  git cat-file blob "$RESUME_HEAD:$1" > "$work/ours"
  git merge-file -q --zdiff3 -L 'previous candidate' -L 'custom before' -L 'custom now' "$work/ours" "$work/base" "$work/theirs" || rc=$?
  [ "$rc" -lt 128 ] || die "not resumable: git merge-file failed on $1 (exit $rc)" # a binary file
  git checkout -q "$RESUME_HEAD" -- "$1"
  cat "$work/ours" > "$1"
  # Staged here: finish stages what differs from the fresh merge, so a merge equal to it left the previous candidate's file staged.
  git add --sparse -- "$1"
  [ "$rc" -eq 0 ] || printf '%s\n' "$1" >> "$work/open"
}

git -c core.quotePath=false diff --name-status --no-renames "$prev_base" "$base_sha" > "$work/custom-diff"
: > "$work/custom-changed"
while IFS=$'\t' read -r status p; do
  [ -n "$p" ] || continue
  printf '%s\n' "$p" >> "$work/custom-changed"
  if our_wins_path "$p"; then continue; fi
  case "$p" in package.json | */package.json | pnpm-lock.yaml) die "not resumable: custom changed $p" ;; esac
  old="$(entry "$old_commit" "$p")"; new="$(entry "$upstream_sha" "$p")"
  before="$(entry "$prev_base" "$p")"; prev="$(entry "$RESUME_HEAD" "$p")"; now="$(entry "$base_sha" "$p")"
  if [ "$old" = "$new" ] && [ "$prev" = "$before" ]; then continue; fi # (a): the fresh merge is checked out
  # (b), for a regular file whose mode is the same on all three sides.
  if [ "$status" = M ] && [ "${old:+present}" = "${new:+present}" ] && [[ "${before%% *}" = 100* ]] \
    && [ "${before%% *}" = "${prev%% *}" ] && [ "${before%% *}" = "${now%% *}" ]; then
    merge_custom_change "$p"
  else
    die "not resumable: custom changed $p, which the previous candidate or upstream changed too ($status)"
  fi
done < "$work/custom-diff"

# Everything else is the previous head's.
while IFS= read -r p; do
  [ -n "$p" ] || continue
  if our_wins_path "$p" || grep -qxF -- "$p" "$work/custom-changed"; then continue; fi
  if git cat-file -e "$RESUME_HEAD:$p" 2>/dev/null || listed "$p"; then
    take "$RESUME_HEAD" "$p"
  elif ! git cat-file -e "$upstream_sha:$p" 2>/dev/null; then
    printf '%s\n' "$DELETE_SENTINEL" > "$p" # a file of ours a repair round deleted: finish removes it, as it did then
  else
    die "not resumable: the previous candidate lacks $p, which upstream has"
  fi
done < <(git -c core.quotePath=false diff --name-only --no-renames "$fresh" "$RESUME_HEAD")
{ git -c core.quotePath=false diff --name-only --no-renames "$fresh"; git -c core.quotePath=false ls-files --others --exclude-standard; } \
  | LC_ALL=C sort -u > "$work/carried"

# finish judges only the files the facts list as conflicted. A conflict of the fresh merge that is not open was decided by the
# previous candidate (`agent`); an open one stays `unresolved`, which with NO_MODEL=1 also holds for one without markers.
open_json="$(jq -R -s -c 'split("\n") | map(select(length > 0))' "$work/open")"
jq --argjson open "$open_json" '.conflicts |= map(if (.resolution == "pending" or .resolution == "agent" or .resolution == "unresolved")
  then .path as $p | .resolution = (if ($open | index($p)) then "unresolved" else "agent" end) else . end)' "$facts" > "$work/facts" && cp "$work/facts" "$facts"
while IFS= read -r p; do
  [ -n "$p" ] || continue
  if listed "$p" || [ ! -f "$p" ]; then continue; fi
  kind=other
  if has_markers "$p"; then kind=content; fi
  jq --arg p "$p" --arg k "$kind" --argjson h "$(count_markers "$p")" \
    '.conflicts += [{path: $p, kind: $k, hunks: $h, resolution: "unresolved"}]' "$facts" > "$work/facts" && cp "$work/facts" "$facts"
done < <(LC_ALL=C sort -u "$work/open")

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

NO_MODEL=1 bash "$tools/sync-merge.sh" finish --repair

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
