#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/verdict-dispatch.sh, bin/review-loop-verdict
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, security-code, verdict, base-suspect, dup-group-keep:time-hard-limit, pwsh-not-required
# #2929: a codex review that did not cover the whole change closes no concern it did not judge; with an untrusted
# base a MEDIUM of the last round needs an accept.
# TL3 gap: no real codex model.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
AGENTS_ROOT="$SCRIPT_CHECKOUT_ROOT"
SUITE_DIR="$AGENTS_ROOT/tests/bin/bin-codex-review-loop-security-code"
# shellcheck source=../lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh" || exit 1
# shellcheck source=bin-codex-review-loop-security-code/_lib.sh
. "$SUITE_DIR/_lib.sh" || exit 1
# shellcheck source=bin-codex-review-loop-security-code/_baseline-lib.sh
. "$SUITE_DIR/_baseline-lib.sh" || exit 1
harness_isolate "$TMPDIR_BASE/iso"

# dispatch_row — dispatch_codex_verdict with the real review-loop-verdict over a hand-made tally; the two ledger
# writers only report that they ran. Prints "<exit> closed|escalate|terminal|open".
dispatch_row() (
    HIGH_N="$1" MED_N="$2" LOW_N="$3" ROUND="$4" CAP="$5" TMP_OUT="$TMPDIR_BASE/vd-out.txt" LEDGER="$TMPDIR_BASE/vd-ledger.txt"
    RISK_SIGNAL="" BL_ROW_SCOPE=delta FINAL_EXIT=0 DID=open
    printf '%s\n\n## Codex Review: PERFORMED\n' "$6" > "$TMP_OUT"
    printf 'C1|LOW|open|1|%s|0a1b2c3d|a1a1a1a1|review-code-codex|review-code-codex|%s|the name is unclear\n' "$4" "$7" > "$LEDGER"
    # shellcheck source=../../bin/lib/codex-review-loop/verdict-dispatch.sh
    . "$AGENTS_ROOT/bin/lib/codex-review-loop/verdict-dispatch.sh"
    close_ledger_on_approve() { DID=closed; }
    finalize_ledger() { DID="$1"; }
    dispatch_codex_verdict
    printf '%s %s' "$FINAL_EXIT" "$DID"
)

case_begin "a-review-that-did-not-cover-everything-closes-no-open-concern" "bin/lib/codex-review-loop/verdict-dispatch.sh"
while IFS='~' read -r label tally scope flags want; do
    # shellcheck disable=SC2086  # the tally is five words
    assert_eq "$label" "$want" "$(dispatch_row $tally "$scope" "$flags")"
done <<'TABLE'
all files read, a LOW is left~0 0 1 2 3~## Codex Review Scope: MODEL — m~-~0 closed
unread files, a LOW not judged, a round is left~0 0 1 2 3~## Codex Review Scope: TRUNCATED — 1/2~stale~1 open
unread files, a LOW not judged, the last round~0 0 1 3 3~## Codex Review Scope: TRUNCATED — 1/2~stale~2 escalate
unread files, a LOW the review judged again~0 0 1 2 3~## Codex Review Scope: TRUNCATED — 1/2~-~0 closed
an untrusted base, a LOW not judged, the last round~0 0 1 3 3~## Codex Review Scope: BASE-SUSPECT — x~stale~2 escalate
unread files, a MEDIUM, the last round~0 1 0 3 3~## Codex Review Scope: TRUNCATED — 1/2~-~2 escalate
an untrusted base, a MEDIUM, the last round~0 1 0 3 3~## Codex Review Scope: BASE-SUSPECT — x~-~2 escalate
all files read, a MEDIUM, the last round~0 1 0 3 3~## Codex Review Scope: MODEL — m~-~0 closed
TABLE
case_end

case_begin "a-medium-under-an-untrusted-base-needs-an-accept" "bin/lib/codex-review-loop/verdict-dispatch.sh"
new_env
use_repo ue-base
RL_EXTRA=(--base-state SUSPECT)
gate_cli() { node "$(np "$AGENTS_ROOT/tests/bin/feature-2929-loop-gaps/gate-cli.js")" "$1" "$SID" "$2" "$(np "$RL_REPO")" 2>&1; }
# The step before review_security is complete, review_security itself is still open.
gate_cli seed run_tests
printf '# Detail\n' > "$PLANS/$SID-detail.md"
RL_CODEX_BODY="$TMPDIR_BASE/body-medium.txt"
mk_body "$RL_CODEX_BODY" "$(anchored MEDIUM - reviewed.txt 5 correctness 'the retry has no limit')"
run_loop
assert_eq "precondition: round 1 raises the MEDIUM" "1" "$LAST_RC"
CID="$(id_for_text "$(ledger_file "$PLANS" "$SID")" 'the retry has no limit')"
mk_body "$RL_CODEX_BODY" "$(anchored MEDIUM "$CID" reviewed.txt 5 correctness 'the retry has no limit')"
run_loop
assert_contains "precondition: the last round reports the base" "## Codex Review Scope: BASE-SUSPECT" "$LAST_OUT"
assert_not_contains "precondition: every diff was read" "TRUNCATED" "$LAST_OUT"
assert_eq "the last round escalates" "2" "$LAST_RC"
assert_eq "nothing is Dropped" "state=none" "$(dropped_state)"
assert_eq "the accept applies for the open concern" "true residual" "$(gate_cli exit review_security)"
assert_eq "the commit gate blocks before the accept" "blocked" "$(gate_cli gate review_security)"
assert_eq "the accept sentinel is applied" "applied" "$(gate_cli accept review_security)"
assert_eq "the commit gate passes after the accept" "open" "$(gate_cli gate review_security)"
case_end

sc_finish
