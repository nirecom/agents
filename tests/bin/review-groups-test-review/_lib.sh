# tests/bin/review-groups-test-review/_lib.sh — the checkout, the assemble and the loop of tests/bin/review-groups-test-review*.sh.
# Tests: bin/review-plan-codex
# Tags: TL2, scope:common, review-groups, codex-review-loop, test-review, test-infrastructure, pwsh-not-required
# Sourced after the feature-2937 loop fixture and tests/lib/codex-reviewer-fixture.sh.
# shellcheck disable=SC2034  # the globals set here are read by the entries
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "review-groups-test-review/_lib.sh: source only" >&2; exit 1; fi

cp "$SCRIPT_CHECKOUT_ROOT/bin/review-plan-codex" "$ROOT/bin/review-plan-codex"
cp "$SCRIPT_CHECKOUT_ROOT/bin/build-codex-context" "$ROOT/bin/build-codex-context"
cxf_isolate
CXF_LOG_DIR="$FX_TMP/cx"
cxf_write_codex "$FX_TMP/fakebin" "$CXF_LOG_DIR"
export PATH="$FX_TMP/fakebin:$PATH"

export CODEX_REVIEW_MAX_DIFF_LINES=50
INTENT_TEXT="the goal of this change"
PLAN_TEXT="the reasons for this change"
FINDING="an unchecked input reaches the shell"

# tr_seed <sid> — a new review cycle with its plan files; sets SID.
tr_seed() {
    SID="$1"
    st seed "$SID"
    printf '# Intent\n\n## Goal\n\n%s\n' "$INTENT_TEXT" > "$P/$SID-intent.md"
    printf '# Outline\n\n%s\n' "$PLAN_TEXT" > "$P/$SID-outline.md"
}
# trin — the assemble into $P/$SID-tr.md; trloop [args] — the real loop over it. Sets L_RC / L_OUT.
trin() {
    ( cd "${REPO:?}" && AGENTS_MAIN_ROOT="$ROOT" node "$ROOT/bin/assemble-test-review-input.js" --session "$SID" --worktree "$REPO" --output "$P/$SID-tr.md" ) >/dev/null 2>"$FX_TMP/trin.err"
    assert_eq "precondition: the assemble writes the input" "0" "$?"
}
trloop() {
    L_RC=0
    L_OUT="$( cd "${REPO:?}" || exit 1
        export AGENTS_MAIN_ROOT="$ROOT"
        bash "$ROOT/bin/run-codex-review-loop" --format test-review --session-id "$SID" --plans-dir "$P" \
            --accepted-tradeoffs "$P/tradeoffs.md" --draft-file "$P/$SID-tr.md" --repo-root "$REPO" --cap 3 "$@" 2>"$FX_TMP/trloop.err"
    )" || L_RC=$?
}
