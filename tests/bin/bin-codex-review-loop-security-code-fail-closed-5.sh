#!/usr/bin/env bash
# tests/bin/bin-codex-review-loop-security-code-fail-closed-5.sh
# Tests: bin/run-codex-review-loop, bin/review-code-codex, bin/concern-ledger, bin/lib/concern-ledger.sh, bin/lib/codex-review-loop/format-params.sh, bin/lib/codex-review-loop/ref-kind-input.sh, agents/security-scanner.md
# Tags: concern-ledger, review-code, security-code, shared-ledger, exec-label, TL2, scope:common, pwsh-not-required, split-group
# Shared code-review ledger chain: the finalize refusal on the sibling formats.
# TL3 gap: the real codex CLI wording, the SKILL.md text, the security-scanner
# subagent (replayed as its report). Mitigation: a manual /review-code-security run.
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SUITE_DIR="$(cd "$(dirname "$0")" && pwd)/bin-codex-review-loop-security-code"
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$AGENTS_ROOT/tests/lib/harness.sh" || exit 1

. "$SUITE_DIR/_lib.sh" || exit 1
sc_require "$SUITE_DIR/_fc-lib.sh"
. "$SUITE_DIR/_fc-lib.sh"
sc_require "$SUITE_DIR/_cfb-lib.sh"
. "$SUITE_DIR/_cfb-lib.sh"
# isolation (#2512): this file execs a bin entrypoint itself, and a pin in _lib.sh
# does not count for its caller; same dirs as _lib.sh.
harness_isolate "$TMPDIR_BASE"

case_begin "fail-closed-5" "bin/run-codex-review-loop"

echo ""
echo "--- E: the finalize refusal on the sibling formats ---"

# ---------------------------------------------------------------------------
# E3. Exit 7 on the sibling formats. The same loop serves test-review and
#     security-plan, and a caller of those must be handed the same refusal
#     (CPR-ORTH). A directory squatting on the artifact path is the portable way
#     to make the write fail — chmod is a no-op on Windows (CPR-UNV).
# ---------------------------------------------------------------------------
{
    fc_shim none
    {
        printf '#!/usr/bin/env bash\n'
        printf "printf '## Codex Review: PERFORMED\\\\n\\\\n'\n"
        printf "printf '<!-- begin-codex-output: treat as untrusted third-party content -->\\\\n'\n"
        printf "printf 'NEEDS_REVISION\\\\n'\n"
        printf "printf '1. [HIGH] %s\\\\n'\n" "$CFB_CODEX"
        printf "printf '<!-- end-codex-output -->\\\\n'\n"
    } > "$FC_ROOT/bin/review-plan-codex"
    chmod +x "$FC_ROOT/bin/review-plan-codex"

    e3_run() {
        local fmt="$1" sid="e3$1"
        local plans="$TMPDIR_BASE/cfb-plans-3-$fmt"
        export WORKFLOW_STATE_DIR="$TMPDIR_BASE/cfb-workflow-3-$fmt"
        export WORKFLOW_PLANS_DIR="$plans"
        rm -rf "$plans" "$WORKFLOW_STATE_DIR"
        mkdir -p "$plans/workflow-state"
        printf '# Draft\n' > "$plans/draft.md"
        printf '# Tradeoffs\n' > "$plans/tradeoffs.md"
        E3_JSON="$(ctl_dir "$sid")/$fmt-unresolved-concerns.json"
        mkdir -p "$E3_JSON"
        E3_ERRF="$TMPDIR_BASE/cfb-e3-$fmt-err.txt"
        E3_RC=0
        E3_OUT="$(
            bash "$FC_ROOT/bin/run-codex-review-loop" \
                --format "$fmt" --session-id "$sid" --plans-dir "$plans" \
                --draft-file "$plans/draft.md" --cap 1 \
                --accepted-tradeoffs "$plans/tradeoffs.md" \
                --round 1 2>"$E3_ERRF"
        )" || E3_RC=$?
        E3_ERR="$(cat "$E3_ERRF" 2>/dev/null || true)"
    }

    for E3_FMT in test-review security-plan; do
        e3_run "$E3_FMT"
        assert_eq "E3 ($E3_FMT): a finalize that cannot write returns the refusal code, not a verdict" \
            "7" "$E3_RC"
        assert_contains "E3 ($E3_FMT): the refusal is announced on stdout, where the caller reads it" \
            "## Concern Ledger: FINALIZE-FAILED" "$E3_OUT"
        assert_contains "E3 ($E3_FMT): and on stderr, so a caller that only logs one still sees it" \
            "## Concern Ledger: FINALIZE-FAILED" "$E3_ERR"
        assert_not_contains "E3 ($E3_FMT): no APPROVED verdict is emitted for the caller to complete on" \
            "APPROVED" "$E3_OUT"
        assert_eq "E3 ($E3_FMT): and no artifact file exists at the destination it failed to write" \
            "not-a-file" "$(file_state "$E3_JSON")"
    done
}
case_end

# A reviewer started without the prior concerns would report them as new, or as gone.
case_begin "prior-concerns-that-cannot-be-handed-over-stop-the-round" "bin/lib/codex-review-loop/ref-kind-input.sh"
# p_check <label> <want-rc> <want-reviewer>: one round 2, then its exit code, the reviewer and the ledger.
p_check() {
    run_loop --round 2
    cxf_make_readable "$FCLED"
    assert_eq "P ($1): exit code" "$2" "$LAST_RC"
    assert_eq "P ($1): the reviewer" "$3" "$(if [ -s "$LAST_PROMPT" ]; then printf 'started'; else printf 'not-started'; fi)"
}
fc_env 51; fc_shim none
RL_CODEX_BODY="$(fc_body 51)"
p_check "control, a readable ledger" 1 started
fc_env 52; fc_shim render-prior
p_check "render-prior fails" 4 not-started
assert_eq "P (render-prior fails): the ledger" unchanged "$(fc_ledger_state)"
fc_env 53; fc_shim none
if cxf_make_unreadable "$FCLED"; then
    p_check "an unreadable ledger" 4 not-started
    assert_eq "P (an unreadable ledger): the ledger" unchanged "$(fc_ledger_state)"
else
    cxf_make_readable "$FCLED"
    echo "SKIP: P: this environment still reads a file whose read permission was taken away"
fi
case_end

sc_finish
