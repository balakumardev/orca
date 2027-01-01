#!/usr/bin/env bash
# Decide what the last model round (round 3) starts from, among the downloaded rounds 1 and 2, and round 0 after a merge that
# needed no model.
# Usage: pick-repair-base.sh ALL_DIR   (ALL_DIR holds round-N/ and gates-N-*/ directories from download-artifact)
#
# Why: a fresh retry from the merge start is only allowed to edit the files the merge left conflicted, so it cannot fix what the
# gates found anywhere else (the rehearsal's last round said the one failing e2e test needed a change outside its four files).
# A repair keeps the best candidate so far, shows the model that candidate's real gate output and lets it edit the conflicted files
# plus the files our customization commits own (agent-round.sh, mode repair).
#
# The base is the candidate pick-round.sh would publish if the pipeline stopped now, restricted to rounds worth continuing: the
# round's output did not contain the API key and its merge is either resolved with gates that reported, or only PARTLY resolved
# (round_score in lib.sh: SCORE_UNRESOLVED + the files still open). A partly resolved candidate is continued, never
# restarted: v1.4.261 ran out of turns in round 1 with 16 of its 22 model files resolved, the restart threw those away and the
# stronger, slower model resolved fewer (11) in its own 60 turns. Lowest score wins (a resolved candidate always beats an unresolved one);
# on a tie the later round (it saw more information).
# When no such candidate exists (every round crashed, leaked, or left a resolved merge whose gates never reported) the answer is
# a fresh `retry`.
# Round 0 (the merge job's candidate, no model) counts only as a RESOLVED merge whose gates reported: a clean or scripted merge with a
# red gate, which round 2 repaired first (custom-sync.yml). In a conflict sync round 0 is the scripts' merge with its markers and has
# no gates, so it is never a base and never the `latest` attempt a retry is shown. Except a RESUMED round 0 (resume-candidate.sh):
# it holds the previous run's resolution, so it is a base while unresolved as well.
# Outputs: mode (repair | retry), prev_round (the base for repair; for retry the latest round that left a candidate, whose
#          unresolved files go into the prompt, or empty), prev_gates_round (prev_round when that round's gate results
#          exist, else empty: the agent workflow downloads gate results only for a non-empty value; a partly resolved candidate has
#          none), score (of the base, or empty).
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

all="${1:?usage: pick-repair-base.sh ALL_DIR}"
base="" base_score=$SCORE_KEY_LEAK latest=""
for n in 0 1 2; do
  score="$(round_score "$all" "$n")" || { log "round $n: no candidate (no facts or no bundle)"; continue; }
  log "round $n: unresolved=$(jq -r '.unresolved' "$all/round-$n/sync-facts.json") key_leak=$(jq -r '.key_leak // false' "$all/round-$n/sync-facts.json") score=$score"
  if [ "$n" -eq 0 ]; then
    if [ "$score" -lt "$SCORE_NO_GATES" ]; then base=0; base_score="$score"; fi # resolved, gates reported (see the header)
    # A resumed round 0 carries the previous run's work: it is a base while unresolved too, never thrown away by a retry.
    if [ "$score" -gt "$SCORE_UNRESOLVED" ] && [ "$score" -lt "$SCORE_KEY_LEAK" ] && jq -e '.resumed != null' "$all/round-0/sync-facts.json" >/dev/null; then base=0; base_score="$score"; fi
    continue
  fi
  latest="$n"
  # SCORE_NO_GATES = resolved but its gates never reported: nothing to repair from.
  if [ "$score" -ne "$SCORE_NO_GATES" ] && [ "$score" -lt "$SCORE_KEY_LEAK" ] && [ "$score" -le "$base_score" ]; then base="$n"; base_score="$score"; fi
done

has_gates() { local g; for g in "$all"/gates-"$1"-*/gates.json; do if [ -s "$g" ]; then return 0; fi; done; return 1; }

if [ -n "$base" ]; then
  if [ "$base_score" -gt "$SCORE_UNRESOLVED" ]; then log "round 3 continues round $base ($((base_score - SCORE_UNRESOLVED)) file(s) still unresolved)"
  else log "round 3 repairs round $base (error score $base_score)"; fi
  gh_out mode repair
  gh_out prev_round "$base"
  if has_gates "$base"; then gh_out prev_gates_round "$base"; else gh_out prev_gates_round ""; fi
  gh_out score "$base_score"
else
  # A retry re-creates the merge, and a merge that needed no model leaves nothing to resolve (sync-merge.sh start commits it, so the
  # round's finish would stop on "not in the middle of the merge"): fail here, with the reason, instead of starting that round.
  case "$(jq -r '.outcome // ""' "$all/round-0/sync-facts.json" 2>/dev/null || true)" in
    clean | scripted) die "the merge needed no model and no round left a candidate with gate results to repair: nothing for round 3 to do" ;;
  esac
  log "no candidate worth continuing: round 3 starts again from the merge${latest:+ (shown what round $latest left)}"
  gh_out mode retry
  gh_out prev_round "$latest"
  if [ -n "$latest" ] && has_gates "$latest"; then gh_out prev_gates_round "$latest"; else gh_out prev_gates_round ""; fi
  gh_out score ""
fi
