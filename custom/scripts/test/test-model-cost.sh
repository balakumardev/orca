#!/usr/bin/env bash
# Test for lib.sh: model_prices (the built-in price table of the models the agent runs on) and model_cost_usd (what a round cost).
# No network, no lookup. Run: bash custom/scripts/test/test-model-cost.sh      (needs bash, jq, awk)
#
# The token counts below are the real ones of the three model rounds of the 2026-11-21 16:51Z sync run; the prices given to model_cost_usd are
# the ones of the model those rounds ran on then, not the table's.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
scripts="$(cd "$here/.." && pwd)"
for t in jq awk; do command -v "$t" >/dev/null 2>&1 || { echo "missing tool: $t"; exit 2; }; done
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
# shellcheck source=../lib.sh
. "$scripts/lib.sh"

fails=0
ok() { printf 'ok   %s\n' "$1"; }
bad() { printf 'FAIL %s\n' "$1"; fails=$((fails + 1)); }
eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1: expected [$3], got [$2]"; fi; }

echo "model_prices: the built-in table, in dollars per million tokens (in, out, cached read)"
eq "deepseek-v4.1-flash: 0.12 in, 0.48 out, 0.0024 cached" "$(model_prices deepseek-v4.1-flash)" "0.12 0.48 0.0024"
eq "claude-haiku-5-5: 0.10 in, 0.50 out, 0.01 cached" "$(model_prices claude-haiku-5-5)" "0.10 0.50 0.01"
eq "a model that is not in the table: nothing, so the round stops instead of guessing a price" "$(model_prices deepseek-ai/Not-There)" ""
eq "the model name of the former route is not in the table" "$(model_prices deepseek-ai/DeepSeek-V4.1-Flash-1017)" ""
eq "an empty name: nothing" "$(model_prices '')" ""
eq "a name is matched whole, not as a prefix" "$(model_prices deepseek-v4.1-flash-2)" ""
eq "the price table needs no network: nothing in it reads a URL" "$(grep -c -E 'curl|https?://' <<<"$(declare -f model_prices)" || true)" "0"

echo "agent_usage_tokens: the tokens of the whole round, from usage and modelUsage (real shapes of the 2026-11-21 and 2026-11-22 runs)"
tok() { printf '%s\n' "$1" > "$tmp/out.json"; agent_usage_tokens "$tmp/out.json"; }
eq "usage is the whole session (126 turns), modelUsage is a little more: modelUsage wins" "$(tok '{"num_turns":126,"usage":{"input_tokens":108282,"cache_read_input_tokens":4741632,"output_tokens":40358},"modelUsage":{"m":{"inputTokens":109691,"outputTokens":46886,"cacheReadInputTokens":4842624,"cacheCreationInputTokens":0}}}')" "109691 4842624 0 46886"
eq "usage is only the last turn (1 turn), modelUsage holds the session: modelUsage wins" "$(tok '{"num_turns":1,"usage":{"input_tokens":333,"cache_read_input_tokens":22656,"output_tokens":235},"modelUsage":{"m":{"inputTokens":92260,"outputTokens":47993,"cacheReadInputTokens":5733504,"cacheCreationInputTokens":0}}}')" "92260 5733504 0 47993"
eq "no modelUsage: usage as it is" "$(tok '{"usage":{"input_tokens":10,"cache_creation_input_tokens":3,"cache_read_input_tokens":20,"output_tokens":5}}')" "10 20 3 5"
eq "two models in modelUsage are added up" "$(tok '{"usage":{"input_tokens":1,"output_tokens":1},"modelUsage":{"a":{"inputTokens":10,"outputTokens":4},"b":{"inputTokens":5,"outputTokens":6,"cacheReadInputTokens":7}}}')" "15 7 0 10"
eq "no usage at all (a refused call): zeros" "$(tok '{"is_error":true,"api_error_status":402}')" "0 0 0 0"
eq "a count that is not a number counts as zero" "$(tok '{"usage":{"input_tokens":"many","output_tokens":-4},"modelUsage":{"m":{"inputTokens":"x","outputTokens":8}}}')" "0 0 0 8"
eq "modelUsage of the wrong type is ignored" "$(tok '{"usage":{"input_tokens":2,"output_tokens":3},"modelUsage":"oops"}')" "2 0 0 3"
eq "a fractional count is floored" "$(tok '{"usage":{"input_tokens":2.9,"output_tokens":3}}')" "2 0 0 3"
eq "a file that is not JSON: zeros" "$(printf 'not json' > "$tmp/out.json"; agent_usage_tokens "$tmp/out.json")" "0 0 0 0"
eq "a file that is missing: zeros" "$(agent_usage_tokens "$tmp/missing.json")" "0 0 0 0"
eq "round 1 of the 2026-11-22 run priced from modelUsage: 4 cents, not 0.02 cents" "$(model_cost_usd 92260 5733504 47993 0.098 0.00294 0.294)" "0.0400"

echo "model_cost_usd: fresh prompt tokens, cached prompt tokens, output tokens, then the three prices"
eq "round 1 (Flash, 126 turns): about 4 cents" "$(model_cost_usd 108282 4741632 40358 0.098 0.00294 0.294)" "0.0364"
eq "round 2 (Flash, 128 turns)" "$(model_cost_usd 148583 6142208 42506 0.098 0.00294 0.294)" "0.0451"
eq "round 1 (the 2026-11-21 Flash tokens) at the table's deepseek-v4.1-flash prices: 0.12 in, 0.0024 cached, 0.48 out" "$(model_cost_usd 108282 4741632 40358 0.12 0.0024 0.48)" "0.0437"
eq "round 3 (Pro, 117 turns): the Pro round is almost all of the run" "$(model_cost_usd 208519 5132544 43890 1.30 0.10 2.60)" "0.8984"
eq "no tokens, no cost" "$(model_cost_usd 0 0 0 1.30 0.10 2.60)" "0.0000"
eq "the same Pro round with every prompt token at the full price (the old upper bound) is about 8 times as much" "$(model_cost_usd 5341063 0 43890 1.30 1.30 2.60)" "7.0575"

exit "$([ "$fails" -eq 0 ] && echo 0 || echo 1)"
