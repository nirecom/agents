#!/usr/bin/env bash
# fake-model-review.sh <checkout> <repo> <out-dir> <port>
# One review through the checkout's own launcher; only the model provider is replaced, by the server on <port>.
# Run by fake-responses-api.js. Exit 0: the launcher judged the review valid. Its output never holds the prompt.
[ "${TEST_FIXTURE_GROUP:-}" = "TL3-codex-reviewer-mcp-fs" ] || { echo "run through the TL3-codex-reviewer-mcp-fs entry" >&2; exit 1; }
set -euo pipefail

CHECKOUT="${1:?}" REPO="${2:?}" OUT="${3:?}" PORT="${4:?}"
mkdir -p "$OUT"
# shellcheck source=/dev/null
source "$CHECKOUT/bin/lib/codex-reviewer.sh"
trap cxr_cleanup EXIT

cxr_prepare "$REPO" || { echo "cxr_prepare: $CXR_REASON"; exit 1; }
CXR_ARGS+=(
  -c 'model_provider="fake"'
  -c "model_providers.fake={name=\"fake\",base_url=\"http://127.0.0.1:$PORT/v1\",wire_api=\"responses\",request_max_retries=0,stream_max_retries=0}"
)
printf '%sReview this.\n' "$CXR_PROMPT_NOTE" > "$OUT/prompt"

rc=0
cxr_exec "$OUT/prompt" "$OUT/stdout" "$OUT/stderr" || rc=$?
echo "cxr_exec: rc=$rc codex-exit=$CXR_EXIT kind=$CXR_KIND reason=$CXR_REASON"
# Anchored, because codex repeats the whole prompt in its stderr.
grep -E '^(mcp: |ERROR|Error|error)' "$OUT/stderr" | tail -n 20 | cut -c1-300 || true
exit "$rc"
