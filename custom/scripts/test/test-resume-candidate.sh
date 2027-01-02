#!/usr/bin/env bash
# Test for resume-candidate.sh: a new sync run continues the previous candidate of a tag on the current custom. Fixture repositories
# only. Run: bash custom/scripts/test/test-resume-candidate.sh   (needs git 2.40+, jq, node; no network, no pnpm).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
scripts="${SCRIPTS_DIR:-$(cd "$here/.." && pwd)}"
for tool in git jq node; do command -v "$tool" >/dev/null 2>&1 || { echo "missing tool: $tool"; exit 2; }; done
tmp="$(mktemp -d)"
trap 'rm -rf "${tmp:?}"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid
unset GITHUB_OUTPUT GITHUB_STEP_SUMMARY

fails=0
ok() { printf 'ok   %s\n' "$1"; }
bad() { printf 'FAIL %s\n' "$1"; fails=$((fails + 1)); }
check() { local name="$1"; shift; if "$@" >/dev/null 2>&1; then ok "$name"; else bad "$name"; fi; }
edit() { awk -v t="$2" -v n="$3" 'NR == n { print t; next } { print }' "$1" > "$1.new" && mv "$1.new" "$1"; } # FILE TEXT LINE

# Upstream 1.0.0 -> 1.0.1 changes line 5 of theta; we change the same line, so the merge conflicts. `other` is untouched by us.
# Upstream also changes `page`, which we do not touch until after the previous candidate exists.
src="$tmp/source"
git init -q -b main "$src"
(
  cd "$src"
  mkdir src
  for f in theta other page; do seq 1 40 | sed "s/^/$f line /" > "src/$f.ts"; done
  seq 1 40 | sed 's/.*/export const util&: number = &/' > src/util.ts
  git add -A && git commit -q -m "upstream 1.0.0" && git tag v1.0.0
  git branch custom
  edit src/theta.ts "theta UPSTREAM" 5
  edit src/page.ts "page UPSTREAM" 5
  mkdir src/lib && git mv src/util.ts src/lib/util.ts
  git add -A && git commit -q -m "upstream 1.0.1" && git tag v1.0.1
  git checkout -q custom
  edit src/theta.ts "theta CUSTOM" 5
  seq 1 10 | sed "s/^/ours line /" > src/ours-only.ts
  mkdir custom && echo v1.0.0 > custom/BASE
  git add -A && git commit -q -m "our change

Orca-Custom-Patch: test"
)
UPSTREAM_SHA="$(git -C "$src" rev-parse 'v1.0.1^{commit}')"
BASE0="$(git -C "$src" rev-parse custom)"

sync_env() { # OUT; like CI, no GIT_* identity in the environment: the scripts' own `git config` identity signs their commits
  env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL SYNC_OUT="$1" UPSTREAM_SHA="$UPSTREAM_SHA" BASE_SHA="$(git -C "$src" rev-parse custom)" BASE_BRANCH=custom BRANCH=sync/v1.0.1 \
    LABEL=v1.0.1 TAG=v1.0.1 IS_TEST=false TAG_IS_RELEASE=true "${@:2}"
}
fresh() { # NAME: a clone of custom with the fresh round 0 of the merge job in $tmp/NAME/out
  local d="$tmp/$1"
  mkdir -p "$d"
  git clone -q --no-hardlinks --single-branch --branch custom "$src" "$d/repo"
  git -C "$d/repo" fetch -q origin 'refs/tags/*:refs/tags/*'
  ( cd "$d/repo" && sync_env "$d/out" bash "$scripts/sync-merge.sh" start && { [ -f .git/MERGE_HEAD ] && sync_env "$d/out" NO_MODEL=1 bash "$scripts/sync-merge.sh" finish || true; } ) > "$d/start.log" 2>&1
}
resume() { # NAME HEAD
  local d="$tmp/$1"
  ( cd "$d/repo" && sync_env "$d/out" RESUME_HEAD="$2" RESUME_PR=7 bash "$scripts/resume-candidate.sh" ) > "$d/resume.log" 2>&1 \
    || { bad "$1: resume-candidate.sh ran"; sed 's/^/    /' "$d/resume.log" | tail -n 30; }
}
fact() { jq -r "$2" "$tmp/$1/out/sync-facts.json"; } # NAME JQ
at() { git -C "$tmp/$1/repo" show "sync/v1.0.1:$2"; } # NAME PATH
has_line() { local t; t="$(at "$1" "$2")" && grep -qxF -- "$3" <<<"$t"; } # NAME PATH LINE
absent() { ! git -C "$tmp/$1/repo" cat-file -e "sync/v1.0.1:$2" 2>/dev/null; }

# ---- the previous candidate: a model resolves theta, then a repair round edits `other`, adds a file and deletes one of ours -------
fresh prev
(
  cd "$tmp/prev/repo"
  git checkout -q -B sync/v1.0.1 "$BASE0"
  rm -f "$tmp/prev/out/sync-facts.json"
  sync_env "$tmp/prev/out" bash "$scripts/sync-merge.sh" start
  seq 1 40 | sed "s/^/theta line /" > src/theta.ts
  edit src/theta.ts "theta BOTH" 5
  sync_env "$tmp/prev/out" bash "$scripts/sync-merge.sh" finish
  edit src/other.ts "other REPAIRED" 20
  echo "added by a repair round" > src/added.ts
  echo DELETE-THIS-FILE > src/ours-only.ts
  sync_env "$tmp/prev/out" bash "$scripts/sync-merge.sh" finish --repair
  git push -q origin sync/v1.0.1
) > "$tmp/prev/prev.log" 2>&1 || { bad "the previous candidate was built"; tail -n 30 "$tmp/prev/prev.log"; exit 1; }
HEAD1="$(git -C "$src" rev-parse sync/v1.0.1)"
check "the previous candidate is resolved" test "$(fact prev .unresolved)" = false

# ---- same custom: the resumed candidate holds exactly the previous tree ----------------------------------------------------------
fresh same; resume same "$HEAD1"
check "same custom: resumed" test "$(fact same '.resumed.pr')" = 7
check "same custom: nothing unresolved" test "$(fact same '.unresolved')|$(fact same .outcome)" = "false|scripted"
check "same custom: the same tree as before" test "$(git -C "$tmp/same/repo" rev-parse 'sync/v1.0.1^{tree}')" = "$(git -C "$src" rev-parse "$HEAD1^{tree}")"
check "same custom: the conflict counts as resolved by the model" test "$(fact same '.conflicts[] | select(.path == "src/theta.ts") | .resolution')" = agent
check "carried new file: recorded as a repair file" test "$(fact same '.repair_new_files | join(",")')" = src/added.ts
check "carried new file: in the gate scope" grep -qxF src/added.ts "$tmp/same/out/our-files.txt"
check "carried edit: in the gate scope" grep -qxF src/other.ts "$tmp/same/out/our-files.txt"
check "carried edit: listed as an upstream edit" test "$(fact same '.repair_upstream_edits | join(",")')" = src/other.ts
check "carried delete: recorded" test "$(fact same '.repair_deleted | join(",")')" = src/ours-only.ts
check "same custom: canonical parents" test "$(git -C "$tmp/same/repo" rev-parse 'sync/v1.0.1^1')|$(git -C "$tmp/same/repo" rev-parse 'sync/v1.0.1^2^1')" = "$BASE0|$UPSTREAM_SHA"
check "the bundle holds the resumed commit" git -C "$tmp/same/repo" bundle verify "$tmp/same/out/merge.bundle"

# ---- custom moved, no overlap: custom's new changes merge into the previous content ----------------------------------------------
( cd "$src" && edit src/theta.ts "theta CUSTOM TWO" 30 && edit src/page.ts "page CUSTOM LATE" 30 && printf "import { util1 } from './util'\nexport const mine = util1\n" > src/new-custom.ts && git add -A && git commit -q -m "more of ours" )
fresh moved; resume moved "$HEAD1"
check "custom moved: nothing unresolved" test "$(fact moved '.unresolved')" = false
check "custom moved: the previous resolution stays" has_line moved src/theta.ts "theta BOTH"
check "custom moved: custom's change is merged in" has_line moved src/theta.ts "theta CUSTOM TWO"
# The merge of the two sides equals the fresh merge here: written only to the work tree, it was dropped from the commit.
check "custom moved: a first change to a file upstream changed is kept" has_line moved src/page.ts "page CUSTOM LATE"
check "custom moved: beside upstream's change to it" has_line moved src/page.ts "page UPSTREAM"
check "custom moved: custom's new file keeps the fresh merge's repointed import" has_line moved src/new-custom.ts "import { util1 } from './lib/util'"
check "custom moved: the repair edit stays" has_line moved src/other.ts "other REPAIRED"
check "custom moved: the deletion stays" absent moved src/ours-only.ts
check "custom moved: the first parent is the new tip" test "$(git -C "$tmp/moved/repo" rev-parse 'sync/v1.0.1^1')" = "$(git -C "$src" rev-parse custom)"

# ---- custom moved and changed the resolved line: markers, listed unresolved, the repair work stays -------------------------------
( cd "$src" && edit src/theta.ts "theta CUSTOM THREE" 5 && edit src/other.ts "other OURS" 20 && git add -A && git commit -q -m "touch the same lines" )
fresh clash; resume clash "$HEAD1"
check "conflict: unresolved, outcome conflicts" test "$(fact clash '.unresolved')|$(fact clash .outcome)" = "true|conflicts"
check "conflict: both files listed" test "$(fact clash '.unresolved_files | sort | join(",")')" = src/other.ts,src/theta.ts
check "conflict: the file custom and the repair both changed has an entry" test "$(fact clash '.conflicts[] | select(.path == "src/other.ts") | .kind + "|" + .resolution')" = "content|unresolved"
check "conflict: the sentinel names them" has_line clash custom/UNRESOLVED-MERGE.txt src/theta.ts
check "conflict: the new file is still carried" has_line clash src/added.ts "added by a repair round"

# ---- the next run's guard accepts what a resume produced (stale-sync-pr.sh head_is_untouched), so a candidate can be continued again
commit_json() { # REPO_DIR SHA -> the REST shape of a commit
  git -C "$1" show -s --format='%P%x00%ae%x00%ce%x00%B' "$2" \
    | jq -R -s -c 'split("\u0000") | {parents: [.[0] | split(" ")[] | {sha: .}], author: {email: .[1]}, committer: {email: .[2]}, message: .[3]}'
}
untouched() ( # NAME
  # shellcheck source=/dev/null
  . "$scripts/lib.sh"; . "$scripts/stale-sync-pr.sh"
  dir="$tmp/$1/repo"
  gh() { commit_json "$dir" "${2##*/}"; }
  head_is_untouched o/r "$(git -C "$dir" rev-parse sync/v1.0.1)" "$UPSTREAM_SHA"
)
check "a resumed candidate passes the untouched-head guard of the next run" untouched same
check "an unresolved resumed candidate passes it too" untouched clash

# ---- a previous candidate that was never resolved stays unresolved ----------------------------------------------------------------
fresh raw
git -C "$tmp/raw/repo" push -q -f origin sync/v1.0.1:sync/raw
fresh again; resume again "$(git -C "$tmp/raw/repo" rev-parse sync/v1.0.1)"
check "unresolved before: still unresolved" test "$(fact again '.unresolved')|$(fact again '.unresolved_files | index("src/theta.ts") != null')" = "true|true"

# ---- anything wrong: the fresh candidate stays as it was --------------------------------------------------------------------------
fresh broken
before="$(git -C "$tmp/broken/repo" rev-parse sync/v1.0.1)"
resume broken "$BASE0"
check "not a candidate: the run goes on" grep -q 'OUTPUT resumed=false' "$tmp/broken/resume.log"
check "not a candidate: the fresh commit is untouched" test "$(git -C "$tmp/broken/repo" rev-parse sync/v1.0.1)" = "$before"
check "not a candidate: the facts are untouched" test "$(fact broken '.merge_sha')|$(fact broken '.resumed')" = "$before|null"

# ---- conflicts without markers: a previous decision stands while custom did not touch the file -------------------------------------
src="$tmp/source2"
git init -q -b main "$src"
numbered() { seq 1 20 | sed "s/^/$1 line /"; }
(
  cd "$src"
  mkdir src
  for f in dropped kept removed later; do numbered "$f" > "src/$f.ts"; done
  git add -A && git commit -q -m "upstream 1.0.0" && git tag v1.0.0
  git branch custom
  git rm -q src/dropped.ts src/kept.ts
  edit src/removed.ts "removed UPSTREAM" 5 && edit src/later.ts "later UPSTREAM" 5
  git add -A && git commit -q -m "upstream 1.0.1" && git tag v1.0.1
  git checkout -q custom
  edit src/dropped.ts "dropped CUSTOM" 5 && edit src/kept.ts "kept CUSTOM" 5 && git rm -q src/removed.ts
  mkdir -p src custom && echo v1.0.0 > custom/BASE
  for f in edited obsolete other; do numbered "ours-$f" > "src/ours-$f.ts"; done
  git add -A && git commit -q -m "our change

Orca-Custom-Patch: test"
)
UPSTREAM_SHA="$(git -C "$src" rev-parse 'v1.0.1^{commit}')"
BASE0="$(git -C "$src" rev-parse custom)"

fresh first
(
  cd "$tmp/first/repo"
  git checkout -q -B sync/v1.0.1 "$BASE0"
  rm -f "$tmp/first/out/sync-facts.json"
  sync_env "$tmp/first/out" bash "$scripts/sync-merge.sh" start
  echo DELETE-THIS-FILE > src/dropped.ts
  echo DELETE-THIS-FILE > src/removed.ts
  edit src/kept.ts "kept FITTED" 10
  sync_env "$tmp/first/out" bash "$scripts/sync-merge.sh" finish
  edit src/ours-edited.ts "ours-edited REPAIRED" 10
  echo DELETE-THIS-FILE > src/ours-obsolete.ts
  sync_env "$tmp/first/out" bash "$scripts/sync-merge.sh" finish --repair
  git push -q origin sync/v1.0.1
) > "$tmp/first/prev.log" 2>&1 || { bad "the candidate with marker-free decisions was built"; tail -n 30 "$tmp/first/prev.log"; exit 1; }
HEAD2="$(git -C "$src" rev-parse sync/v1.0.1)"

( cd "$src" && edit src/ours-other.ts "ours-other MOVED" 2 && git add -A && git commit -q -m "custom moves elsewhere" )
fresh stand; resume stand "$HEAD2"
check "untouched by custom: every decision stands" test "$(fact stand '.unresolved')|$(fact stand .outcome)" = "false|scripted"
check "untouched by custom: a dropped file stays dropped" absent stand src/dropped.ts
check "untouched by custom: a deleted file stays deleted" absent stand src/removed.ts
check "untouched by custom: a kept file keeps the model's fit" has_line stand src/kept.ts "kept FITTED"

(
  cd "$src"
  edit src/dropped.ts "dropped CUSTOM TWO" 15 && edit src/kept.ts "kept CUSTOM TWO" 15
  git rm -q src/later.ts
  git add -A && git commit -q -m "custom changes the decided files"
)
open_list=src/dropped.ts,src/kept.ts,src/later.ts,src/removed.ts
fresh touched; resume touched "$HEAD2"
check "decided files changed by custom: no resume" grep -q 'OUTPUT resumed=false' "$tmp/touched/resume.log"
check "decided files changed by custom: the fresh merge stands" has_line touched src/kept.ts "kept CUSTOM TWO"

# ---- a candidate no model worked on (skip_agent publishes round 0) is not continued as decided ------------------------------------
fresh skipped
check "no model: conflicts without markers are not decided" test "$(fact skipped .unresolved)|$(fact skipped '.unresolved_files | sort | join(",")')" = "true|$open_list"
git -C "$tmp/skipped/repo" push -q -f origin sync/v1.0.1:sync/skipped
fresh after; resume after "$(git -C "$tmp/skipped/repo" rev-parse sync/v1.0.1)"
check "continued from it: still open, outcome conflicts" test "$(fact after .outcome)|$(fact after '.unresolved_files | sort | join(",")')" = "conflicts|$open_list"

# ---- a round cut short decides what it changed; the next run keeps the rest open --------------------------------------------------
fresh half
(
  cd "$tmp/half/repo"
  echo DELETE-THIS-FILE > src/dropped.ts
  edit src/kept.ts "kept FITTED" 10
  printf 'src/later.ts\nsrc/removed.ts\n' > "$tmp/half/untouched.txt"
  sync_env "$tmp/half/out" UNTOUCHED="$tmp/half/untouched.txt" bash "$scripts/sync-merge.sh" finish --repair
  git push -q -f origin sync/v1.0.1:sync/half
) > "$tmp/half/round.log" 2>&1 || { bad "the cut-short round ran"; tail -n 30 "$tmp/half/round.log"; }
check "cut short: only the files it left alone stay open" test "$(fact half '.unresolved_files | sort | join(",")')" = src/later.ts,src/removed.ts
fresh rest; resume rest "$(git -C "$tmp/half/repo" rev-parse sync/v1.0.1)"
check "continued from it: the open list is the same" test "$(fact rest '.unresolved_files | sort | join(",")')" = src/later.ts,src/removed.ts
check "continued from it: the decisions stand" has_line rest src/kept.ts "kept FITTED"
check "continued from it: the dropped file stays dropped" absent rest src/dropped.ts

# ---- what custom may change under a candidate: upstream moves x.ts to y.ts and deletes gone.ts ------------------------------------
src="$tmp/source3"
git init -q -b main "$src"
(
  cd "$src"
  mkdir src
  for f in x gone; do numbered "$f" > "src/$f.ts"; done
  git add -A && git commit -q -m "upstream 1.0.0" && git tag v1.0.0
  git branch custom
  git mv src/x.ts src/y.ts && git rm -q src/gone.ts
  git add -A && git commit -q -m "upstream 1.0.1" && git tag v1.0.1
  git checkout -q custom
  edit src/gone.ts "gone CUSTOM" 5
  mkdir -p src custom && echo v1.0.0 > custom/BASE
  for f in edited quiet; do numbered "ours-$f" > "src/ours-$f.ts"; done
  echo '{"name":"fixture"}' > package.json
  git add -A && git commit -q -m "our change

Orca-Custom-Patch: test"
)
UPSTREAM_SHA="$(git -C "$src" rev-parse 'v1.0.1^{commit}')"
BASE0="$(git -C "$src" rev-parse custom)"
fresh third
(
  cd "$tmp/third/repo"
  echo DELETE-THIS-FILE > src/gone.ts
  numbered grown >> src/y.ts
  edit src/ours-edited.ts "ours-edited REPAIRED" 10
  sync_env "$tmp/third/out" bash "$scripts/sync-merge.sh" finish --repair
  git push -q origin sync/v1.0.1
) > "$tmp/third/prev.log" 2>&1 || { bad "the third candidate was built"; tail -n 30 "$tmp/third/prev.log"; exit 1; }
HEAD3="$(git -C "$src" rev-parse sync/v1.0.1)"

moved_on() { # NAME CMD...: custom is BASE0 plus what CMD changes; then the fresh merge and the resume of the third candidate
  git -C "$src" reset -q --hard "$BASE0"
  ( cd "$src" && "${@:2}" && git add -A && git commit -q -m "$1" )
  fresh "$1"; resume "$1" "$HEAD3"
}
refused() { grep -q 'OUTPUT resumed=false' "$tmp/$1/resume.log"; } # NAME

moved_on fix edit src/x.ts "x FIXED" 5
check "moved, repaired, then fixed by custom: no resume" refused fix
check "moved, repaired, then fixed by custom: the fix is in the moved file" has_line fix src/y.ts "x FIXED"

moved_on back edit src/gone.ts "gone CUSTOM TWO" 15
check "custom changes a file the candidate deleted: no resume" refused back
check "custom changes a file the candidate deleted: it is back and open" has_line back src/gone.ts "gone CUSTOM TWO"
check "custom changes a file the candidate deleted: listed unresolved" test "$(fact back '.unresolved_files | join(",")')" = src/gone.ts

moved_on drop git rm -q src/ours-edited.ts
check "custom deletes a file a repair edited: no resume" refused drop
check "custom deletes a file a repair edited: it stays deleted" absent drop src/ours-edited.ts

moved_on quiet git rm -q src/ours-quiet.ts
check "custom deletes a file nobody else touched: resumed" test "$(fact quiet '.resumed.pr')|$(fact quiet .unresolved)" = "7|false"
check "custom deletes a file nobody else touched: deleted, the candidate's work stays" absent quiet src/ours-quiet.ts
check "custom deletes a file nobody else touched: the repair edit stays" has_line quiet src/ours-edited.ts "ours-edited REPAIRED"

moved_on manifest edit package.json '{"name":"fixture2"}' 1
check "custom changes package.json: no resume" refused manifest

if [ "$fails" -eq 0 ]; then echo "resume-candidate: all checks passed"; else echo "resume-candidate: $fails check(s) FAILED"; exit 1; fi
