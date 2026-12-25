#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/review-wrapper-control.sh, skills/make-outline-plan/scripts/run-codex-review-loop.sh, skills/make-detail-plan/scripts/run-codex-review-loop.sh, skills/review-plan-security/scripts/run-codex-review-loop.sh, skills/review-code-security/scripts/run-codex-review-loop.sh, skills/review-tests/scripts/run-codex-review-loop.sh
# Tags: feature-2952, codex-review-loop, terminal-guard, exit9, accept-marker, table-driven, scope:issue-specific, TL2, dup-group-keep:time-hard-limit, confirm-fixed, regression-3229
#
# #2952 (D6) T3-4 / T3-7: an unchanged input stays 8 whatever the ledger says,
# plan exit 2 never arms the guard, and the accept CLI replaces a stale marker
# but leaves a matching one untouched (idempotent).
# TL3 gap: a real codex round reaching exit 6 is covered by tests/bin/feature-2937-*.sh.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# This file does not look at the reviewer's file reads; its fake codex prints no MCP lines.
# shellcheck source=tests/lib/codex-reviewer-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/codex-reviewer-fixture.sh"
cxf_own_codex
# shellcheck source=tests/skills/feature-2952-exit9-ledger/fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/skills/feature-2952-exit9-ledger/fixture.sh"

case_begin "t3-4-unchanged-stays-8-and-plan-exit2-unarmed" "skills/make-detail-plan/scripts/run-codex-review-loop.sh"
while IFS='|' read -r F S LF M; do
    sid="t3d-$F"; seed_sid "$sid"; L="$(ctl "$sid")/$LF-concern-ledger.txt"
    ledger_open_high "$L" "$LF" "$sid" C1
    wrap "$S" "$sid" 6 "$L"
    reject "$L" "$sid" "$LF" C1
    wrap "$S" "$sid" 1
    assert_eq "$F: input unchanged after exit 6 -> 8 even with no open HIGH" "8" "$W_RC"
done <<EOF
$FORMATS
EOF
for F in outline-plan detail-plan; do
    sid="t3e-$F"; seed_sid "$sid"
    wrap "make-$F" "$sid" 2
    assert_eq "$F: exit 2 passes through" "2" "$W_RC"
    assert_eq "$F: exit 2 does not arm the guard" "missing" "$(clf_file_state "$(ctl "$sid")/$F-terminal.txt")"
done
case_end

case_begin "t3-7-marker-replacement-and-idempotency" "bin/lib/codex-review-loop/review-wrapper-control.sh"
while IFS='|' read -r F S LF M; do
    sid="t3h-$F"; seed_sid "$sid"; L="$(ctl "$sid")/$LF-concern-ledger.txt"; C="$(ctl "$sid")"
    ledger_open_high "$L" "$LF" "$sid" C1
    wrap "$S" "$sid" 6 "$L"
    printf 'accepted_at=2026-01-01T00:00:00Z\nreason=old form\n' > "$C/$M"
    accept "$sid" "$F"
    assert_eq "$F: replacing an old-form marker exits 0" "0" "$A_RC"
    assert_contains "$F: and says so" "replaced stale accept marker" "$A_OUT"
    assert_eq "$F: the marker now holds this terminal's fp" "$(term_line "$sid" "$F" 2)" "$(marker_kv "$C/$M" terminal_fp)"
    printf 'accepted_at=x\nreason=y\nterminal_fp=other\nterminal_ledger=%s\n' "$L" > "$C/$M"
    accept "$sid" "$F"
    assert_contains "$F: a marker of another terminal is replaced too" "replaced stale accept marker" "$A_OUT"
    BEFORE="$(clf_digest "$C/$M")"
    accept "$sid" "$F"
    assert_eq "$F: the same accept again exits 0" "0" "$A_RC"
    assert_contains "$F: and reports already accepted" "already accepted" "$A_OUT"
    assert_eq "$F: without touching the marker" "$BEFORE" "$(clf_digest "$C/$M")"
    bump "$F" "$sid"
    wrap "$S" "$sid" 1
    assert_eq "$F: the re-run passes on the replaced marker" "1" "$W_RC"
done <<EOF
$FORMATS
EOF
case_end

# #3229 S1/S5: fix -> bin/concern-ledger-confirm-fixed -> the re-run is not held at 9; NOT_RESOLVED keeps 9.
# TL3 gap: a real codex round reaching exit 6 and a real codex confirming the fix.
CF_STUB="$T3_TMP/cf-codex"
mkdir -p "$CF_STUB" "$T3_TMP/cf-home"
cat > "$CF_STUB/codex" <<'STUB'
#!/usr/bin/env bash
cat > /dev/null
cat "$CF_STUB_REPLY"
STUB
chmod +x "$CF_STUB/codex"
# confirm_fixed <sid> <fmt> <reply>: the real confirm-fixed CLI over the codex stub. Sets CF_RC.
confirm_fixed() {
    printf '%s\n' "$3" > "$T3_TMP/cf-reply.txt"
    CF_RC=0
    ( cd "$REPO" || exit 1; export HOME="$T3_TMP/cf-home" PATH="$CF_STUB:$PATH" CF_STUB_REPLY="$T3_TMP/cf-reply.txt"; run_with_timeout 60 "$ROOT/bin/concern-ledger-confirm-fixed" --format "$2" --session "$1" --ids C1 ) > /dev/null 2>&1 || CF_RC=$?
}

case_begin "confirm-fixed-clears-the-exit9-guard" "bin/lib/codex-review-loop/review-wrapper-control.sh"
# One plan format only: each wrapper run costs seconds and the exit 9 guard is shared code.
for pair in detail-plan:make-detail-plan; do
    F="${pair%%:*}"; S="${pair#*:}"
    sid="f3229a-$F"; seed_sid "$sid"; L="$(ctl "$sid")/$F-concern-ledger.txt"
    ledger_open_high "$L" "$F" "$sid" C1
    wrap "$S" "$sid" 6 "$L"
    assert_eq "$F: the loop stops at exit 6" "6" "$W_RC"
    assert_contains "$F: the exit 6 message points at confirm-fixed" "concern-ledger-confirm-fixed" "$W_ERR"
    confirm_fixed "$sid" "$F" "C1: RESOLVED the input is now checked"
    assert_eq "$F: confirm-fixed exits 0" "0" "$CF_RC"
    bump "$F" "$sid"
    wrap "$S" "$sid" 1
    assert_eq "$F: the re-run after confirm-fixed is not held at 9" "1" "$W_RC"
done
case_end

case_begin "not-resolved-keeps-9-and-names-confirm-fixed-first" "bin/lib/codex-review-loop/review-wrapper-control.sh"
sid="f3229b-detail-plan"; seed_sid "$sid"; L="$(ctl "$sid")/detail-plan-concern-ledger.txt"
ledger_open_high "$L" detail-plan "$sid" C1
wrap make-detail-plan "$sid" 6 "$L"
confirm_fixed "$sid" detail-plan "C1: NOT_RESOLVED the input is still unchecked"
assert_eq "detail-plan: C1 stays open after NOT_RESOLVED" "open" "$(awk -F'|' '$1 == "C1" { print $3 }' "$L" | tr -d '\r')"
bump detail-plan "$sid"
wrap make-detail-plan "$sid" 1
assert_eq "detail-plan: a NOT_RESOLVED answer keeps the guard at 9" "9" "$W_RC"
assert_contains "the exit 9 message names confirm-fixed" "concern-ledger-confirm-fixed" "$W_ERR"
assert_contains "the exit 9 message names accept-exit6-residual" "accept-exit6-residual" "$W_ERR"
BEFORE_CF="${W_ERR%%concern-ledger-confirm-fixed*}"
BEFORE_AC="${W_ERR%%accept-exit6-residual*}"
assert_eq "confirm-fixed is named before accept-exit6-residual" "yes" "$([ "${#BEFORE_CF}" -lt "${#BEFORE_AC}" ] && echo yes || echo no)"
case_end

finish
