#!/usr/bin/env bash
# tests/bin/feature-1993-control-paths-context-out.sh
# Tests: bin/lib/codex-review-loop/control-paths.sh
# Tags: TL2, codex, review-loop, control-dir, codex-context, scope:issue-specific
# #1993 S3: every loop format owns its bundle, <CONTROL_DIR>/<fmt>-codex-context.md, so a
# test-review bundle with the detail never feeds a plan-format round (one marker per bundle).
# The built marker keeps its name. Sourced exactly as bin/run-codex-review-loop sources it.
# TL3 gap: concurrent rounds of two formats in one live session are not exercised.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
CP_ROOT="$(make_tmp)"
readonly CP_ROOT
trap 'cd / 2>/dev/null; rm -rf "$CP_ROOT"' EXIT
harness_isolate "$CP_ROOT/iso"
unset CLAUDE_CODE_SESSION_ID
cd "$CP_ROOT" || exit 1

R="$SCRIPT_CHECKOUT_ROOT"
ck() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=$(printf '%q' "$2") got=$(printf '%q' "${3:0:300}")"; fi; }
# paths_of <sid> <format> — "CONTROL_DIR|CONTEXT_OUT|MARKER" after sourcing control-paths.sh.
paths_of() {
  run_with_timeout 30 bash -c '
    SID="$2"; FORMAT="$3"; LEDGER_FORMAT="$3"; LEDGER_OVERRIDE=""
    . "$1/bin/lib/safe-state-path.sh" || exit 9
    . "$1/bin/lib/codex-review-loop/control-paths.sh" || exit 9
    printf "%s|%s|%s" "$CONTROL_DIR" "$CONTEXT_OUT" "$MARKER"' _ "$R" "$1" "$2" 2>/dev/null
}

case_begin "context-out-per-format" "bin/lib/codex-review-loop/control-paths.sh"
SEEN=""
for fmt in detail-plan outline-plan security-plan test-review security-code; do
  P="$(paths_of cp1993 "$fmt")"; rc=$?
  ck "$fmt: control-paths.sh loads (precondition)" "0" "$rc"
  CD="${P%%|*}"; REST="${P#*|}"; CO="${REST%%|*}"; MK="${REST#*|}"
  ck "$fmt: CONTEXT_OUT is <CONTROL_DIR>/$fmt-codex-context.md" "$CD/$fmt-codex-context.md" "$CO"
  ck "$fmt: the built marker keeps its name" "$CD/codex-context.$fmt.built" "$MK"
  SEEN="$SEEN $CO"
done
ck "the five formats name five distinct bundles" "5" "$(printf '%s\n' $SEEN | sort -u | awk 'END{print NR}')"
ck "no format writes the shared legacy name codex-context.md" "0" "$(printf '%s\n' $SEEN | grep -c -E '/codex-context\.md$' || true)"
case_end

case_begin "context-out-stable" "bin/lib/codex-review-loop/control-paths.sh"
A="$(paths_of cp1993 test-review)"; B="$(paths_of cp1993 test-review)"
ck "test-review: re-sourcing yields the same paths (idempotent)" "$A" "$B"
O="$(paths_of cp1993other test-review)"
ck "another session's bundle lives in its own control dir" "no" "$([ "${A#*|}" = "${O#*|}" ] && printf yes || printf no)"
BAD_RC=0; paths_of 'bad/../sid' test-review >/dev/null || BAD_RC=$?
ck "an unsafe session id still halts (exit 4) before any path is set" "4" "$BAD_RC"
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -eq 0 ]
