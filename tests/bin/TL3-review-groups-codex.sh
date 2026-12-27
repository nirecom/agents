#!/bin/bash
# tests/bin/TL3-review-groups-codex.sh
# Tests: bin/lib/review-groups/run.sh, bin/review-code-codex
# Tags: codex, codex-reviewer, mcp, review-groups, bin, tl3, scope:common
# A real codex reads every diff of a review split into two groups, and the review ends COMPLETE (#3337).

# Skip gates before set -uo pipefail; the codex gate needs the real PATH, not harness's exit-97 guard stub.
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
[ -x "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" ] && [ -x "$SCRIPT_CHECKOUT_ROOT/bin/review-code-codex" ] || exit 77
# Only an explicit on (exit 1) starts a paid run; a misspelt value or an unreadable config does not.
"$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" --is-off RUN_TL3 off
[ "$?" -eq 1 ] || exit 77
command_guard_use_real
command -v codex >/dev/null 2>&1 || { skip "codex not on PATH"; exit 77; }

# TL3 gap:
# - One run, no retry, two small groups: a model that stops paging a diff of several pages is not provoked.
# - The failed-group and unserved paths, and the test review, run only at TL2 (tests/bin/review-groups-run*.sh).

set -uo pipefail

TMP_ROOT="$(make_tmp)"
readonly TMP_ROOT
trap 'rm -rf "$TMP_ROOT"' EXIT
harness_isolate "$TMP_ROOT"
unset CLAUDE_CODE_SESSION_ID PROJECT_NFR CODEX_NFR_MAX_LINES CODEX_NFR_MAX_BYTES CODEGRAPH MCP_FS_DEBUG
export PLAN_LANG=english CONV_LANG=english CLAUDE_TRANSCRIPT_BASE_DIR="$TMP_ROOT/transcripts"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR" "$TMP_ROOT/cfg"
printf 'CODEGRAPH=off\n' > "$TMP_ROOT/cfg/.env"

REPO="$TMP_ROOT/repo"
if command -v cygpath >/dev/null 2>&1; then REPO="$(cygpath -m "$REPO")"; fi
OUT="$TMP_ROOT/out.txt"
ERR="$TMP_ROOT/err.txt"
SCOPE="$TMP_ROOT/scope.tsv"

# module <name> <default> — a 24-line module, so two of them do not fit in one group of 40 lines.
module() {
  local n
  printf '"use strict";\n// Limits of the %s service, in requests per minute.\nconst LIMITS = {\n' "$1"
  for ((n = 1; n <= 16; n++)); do printf '  tier%s: %s,\n' "$n" "$((n * $2))"; done
  printf '};\nfunction limitOf(tier) {\n  return LIMITS[tier];\n}\nmodule.exports = { limitOf };\n'
}
mkdir -p "$REPO/src"
printf '# Limits\n' > "$REPO/README.md"
git init -q "${REPO:?}"
git -C "${REPO:?}" config core.hooksPath /dev/null
git -C "${REPO:?}" config user.email tl3@example.invalid
git -C "${REPO:?}" config user.name tl3
git -C "${REPO:?}" checkout -q -b main
git -C "${REPO:?}" add -A
git -C "${REPO:?}" commit -q -m initial
git -C "${REPO:?}" checkout -q -b feature
module billing 10 > "$REPO/src/billing.js"
module search 25 > "$REPO/src/search.js"
git -C "${REPO:?}" add -A
git -C "${REPO:?}" commit -q -m "add the limits of two services"

case_begin "two-groups-are-read-to-the-end" "bin/lib/review-groups/run.sh"
(cd "$REPO" && AGENTS_MAIN_ROOT="$TMP_ROOT/cfg" CODEX_REVIEW_MAX_DIFF_LINES=40 run_with_timeout 900 \
  "$SCRIPT_CHECKOUT_ROOT/bin/review-code-codex" --base main --project-root "$REPO" --scope-out "$SCOPE" --no-log) > "$OUT" 2> "$ERR" || true
if grep -q '^## Codex Review: PERFORMED' "$OUT"; then pass "the review was performed"; else fail "not performed: $(head -3 "$OUT")"; fi
if grep -qF '## Codex Review Scope: GROUPED — 2 groups, 2/2 files' "$OUT"; then pass "both groups returned their file"; else fail "no complete GROUPED line: $(grep '^## Codex Review Scope: ' "$OUT")"; fi
if grep -qE 'TRUNCATED|^## Codex Review Scope: BASE-' "$OUT"; then fail "the review is reported as incomplete"; else pass "the review is complete"; fi
assert_eq "$(grep -c '^## Codex Review: ' "$OUT")" 1
assert_eq "$(awk -F'\t' '$1 == "ADOPTED" { print $2 }' "$SCOPE" 2>/dev/null | paste -sd' ' -)" "src/billing.js src/search.js"
if [ "$FAIL" -gt 0 ]; then
  echo "--- codex answer"; sed 's/^/  | /' "$OUT"
  echo "--- end of stderr"; tail -n 60 "$ERR" | cut -c1-300 | sed 's/^/  | /'
fi
case_end

printf '\nResults: %s passed, %s failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
