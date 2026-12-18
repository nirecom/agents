#!/usr/bin/env bash
# Tests: skills/make-detail-plan/SKILL.md, skills/make-outline-plan/SKILL.md, skills/review-plan-security/SKILL.md, skills/review-tests/SKILL.md, skills/_shared/codex-review-loop.md
# Tags: codex-review-loop, raw-persistence, static-protocol, table-driven, scope:issue-specific, pwsh-not-required, TL2
#
# #2068 (P4-2): the wrapper emits the terminal round's codex output, but only the
# four orchestrators can persist it. They are declarative documents, so their
# contract is checked statically — each must name the RAW file for its own format
# with the round as a placeholder, read that round from the file that still
# exists at that exit, and never derive it by subtracting one.
# TL3 gap: whether a real session writes the file (checked at the USER_VERIFIED preflight).
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh"
PASS=0
FAIL=0

pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
assert_contains() {
    if printf '%s' "$3" | grep -Fq -- "$2"; then pass "$1"
    else echo "FAIL: $1 — expected to find $(printf '%q' "$2")"; FAIL=$((FAIL + 1)); fi
}
assert_not_contains() {
    if printf '%s' "$3" | grep -Fq -- "$2"; then
        echo "FAIL: $1 — still contains $(printf '%q' "$2")"; FAIL=$((FAIL + 1))
    else pass "$1"; fi
}
assert_eq() {
    if [ "$2" = "$3" ]; then pass "$1"
    else echo "FAIL: $1 — want=$(printf '%q' "$2") got=$(printf '%q' "$3")"; FAIL=$((FAIL + 1)); fi
}

# win <file> <anchor-regex> — the anchor line plus the nine that follow it, which
# is the block a reader treats as one instruction.
win() { grep -m1 -A 9 -E -- "$2" "$1" 2>/dev/null; }

file_state() { if [ -f "$1" ]; then printf 'present'; else printf 'missing'; fi; }

SHARED="$AGENTS_ROOT/skills/_shared/codex-review-loop.md"

# ---------------------------------------------------------------------------
# 1. Each orchestrator names the RAW file for its own format. The four names are
#    irregular by history, so a row per format is the only honest check: a
#    generic "mentions raw.md" would pass on the wrong filename (CPR-ORTH).
# ---------------------------------------------------------------------------
#    #3275: the stage wrapper's post-round saves the RAW file now, so the names
#    live in the d.1 table of exit-codes.md and each orchestrator only points at
#    bin/codex-review-loop-next-action (behaviour: tests/bin/feature-3275-post-round.sh).
echo ""
echo "--- 2068-raw-1: the four RAW names, one per format, in the shared d.1 table ---"

case_begin "raw-1-four-raw-names" "skills/_shared/codex-review-loop.md"
EXIT_CODES_MD="$AGENTS_ROOT/skills/_shared/codex-review-loop/exit-codes.md"
while IFS='|' read -r FMT SKILL_PATH RAW_SHAPE; do
    case "$FMT" in ''|\#*) continue ;; esac

    SKILL_FULL="$AGENTS_ROOT/$SKILL_PATH"
    assert_eq "1 ($FMT): the orchestrator is present to check" "present" "$(file_state "$SKILL_FULL")"
    BODY="$(cat "$SKILL_FULL" 2>/dev/null)"

    assert_contains "1 ($FMT): the d.1 table names its RAW file with the round left as a placeholder" \
        "| \`$FMT\` | \`$RAW_SHAPE\` |" "$(cat "$EXIT_CODES_MD" 2>/dev/null)"
    assert_contains "1 ($FMT): the orchestrator points at the next-action CLI" \
        "codex-review-loop-next-action" "$BODY"
    assert_not_contains "1 ($FMT): and no longer tells the model to save the raw output itself" \
        "save stdout to" "$BODY"
    # The round is no longer derivable by arithmetic: at a terminal the counter
    # is gone, so "current minus one" has nothing to read.
    assert_not_contains "1 ($FMT): no longer derives the round by subtracting one" \
        "round_number-1" "$BODY"
    assert_not_contains "1 ($FMT): and carries no leftover subtraction expression" \
        "- 1 ))" "$BODY"
    assert_not_contains "1 ($FMT): nor pins the RAW name to round 1" \
        "-codex-round-1-raw.md" "$BODY"
    # LAND is gone as a verdict, so no orchestrator may still route on it.
    assert_not_contains "1 ($FMT): and no longer mentions the removed LAND verdict" \
        "LAND" "$BODY"
done <<'FORMATS'
detail-plan|skills/make-detail-plan/SKILL.md|<session-id>-codex-round-<N>-raw.md
outline-plan|skills/make-outline-plan/SKILL.md|<session-id>-outline-codex-round-<N>-raw.md
security-plan|skills/review-plan-security/SKILL.md|<session-id>-security-plan-codex-round-<N>-raw.md
test-review|skills/review-tests/SKILL.md|<session-id>-test-review-codex-round-<N>-raw.md
FORMATS
case_end

# ---------------------------------------------------------------------------
# 2. Where the round number comes from at each exit. A terminal deletes the
#    counter and writes last-round.txt; a continuation keeps the counter. Reading
#    the wrong one is how the terminal RAW ends up named for a round that has no
#    output — so the source is pinned per exit, not per document.
#    #3275: the wrapper's post-round now reads these files (round source per exit
#    is behaviour-checked in tests/bin/feature-3275-post-round.sh); the d.1 section
#    must say so instead of telling the model to persist the raw output itself.
# ---------------------------------------------------------------------------
echo ""
echo "--- 2068-raw-2: d.1 hands raw persistence to the wrapper's post-round ---"

case_begin "raw-2-round-source-per-exit" "skills/_shared/codex-review-loop/exit-codes.md"
D1_SECTION="$(grep -A 18 -E '^### d\.1\.' "$EXIT_CODES_MD" 2>/dev/null)"
assert_contains "2: the d.1 section is present" "RAW_FILE" "$D1_SECTION"
if printf '%s' "$D1_SECTION" | grep -Eq 'post-round|post_round'; then
    pass "2: d.1 names the wrapper's post-round as the raw writer"
else
    echo "FAIL: 2: d.1 names the wrapper's post-round as the raw writer — no post-round/post_round in d.1"
    FAIL=$((FAIL + 1))
fi
case_end

# ---------------------------------------------------------------------------
# 2b. #2937: exit 1 is a continuation in every format (the counter survives), so
#     the shared exit map sends it to round-number.txt and keeps last-round.txt
#     for the terminals only. #3275: exit 5 (AUTO_EXTEND) is gone from Contract B.
# ---------------------------------------------------------------------------
echo ""
echo "--- 2068-raw-2b: the shared exit map sends every continuation to round-number.txt ---"

case_begin "raw-2b-exit-map-continuations" "skills/_shared/codex-review-loop/exit-codes.md"
assert_eq "2b: the shared exit map is present" "present" "$(file_state "$EXIT_CODES_MD")"
CONT_LINE="$(grep -m1 -E 'Continuing exit' "$EXIT_CODES_MD" 2>/dev/null)"
TERM_LINE="$(grep -m1 -E 'Terminal exits' "$EXIT_CODES_MD" 2>/dev/null)"
assert_contains "2b: the continuing line reads round-number.txt" "round-number.txt" "$CONT_LINE"
assert_not_contains "2b: the continuing line is no longer limited to the multi-round formats" \
    "multi-round formats" "$CONT_LINE"
assert_not_contains "2b: the terminal line no longer claims exit 1 for single-round formats" \
    "single-round formats" "$TERM_LINE"
assert_contains "2b: the terminal line still reads last-round.txt" "last-round.txt" "$TERM_LINE"
case_end

# ---------------------------------------------------------------------------
# 3. ESCALATE persists its raw output too: d.1 lists exit 2 beside exit 6, and
#    no orchestrator keeps a per-exit raw instruction of its own (CPR-ORTH).
# ---------------------------------------------------------------------------
echo ""
echo "--- 2068-raw-3: the escalate terminal saves its output as well ---"

case_begin "raw-3-escalate-saves-raw" "skills/_shared/codex-review-loop/exit-codes.md"
assert_contains "3: d.1 persists the raw output on exit 2 as well as 6" \
    "exit 1, 2, and 6" "$D1_SECTION"
while IFS='|' read -r FMT SKILL_PATH; do
    case "$FMT" in ''|\#*) continue ;; esac
    BLOCK="$(win "$AGENTS_ROOT/$SKILL_PATH" "exit 2\\b")"
    assert_not_contains "3 ($FMT): no exit-2 block of the orchestrator saves raw output itself" \
        "raw.md" "$BLOCK"
done <<'ESCALATE'
detail-plan|skills/make-detail-plan/SKILL.md
outline-plan|skills/make-outline-plan/SKILL.md
security-plan|skills/review-plan-security/SKILL.md
test-review|skills/review-tests/SKILL.md
ESCALATE
case_end

# ---------------------------------------------------------------------------
# 4. The shared contract these four documents follow exists. It is the SSOT: the
#    per-skill text above is a reference to it rather than a fifth copy.
# ---------------------------------------------------------------------------
echo ""
echo "--- 2068-raw-4: the shared codex-review-loop contract ---"

case_begin "raw-4-shared-contract" "skills/_shared/codex-review-loop.md"
assert_eq "4: the shared contract document is present" "present" "$(file_state "$SHARED")"
case_end

echo ""
echo "=== Results: $PASS passed, $FAIL failed ==="
if [ "$FAIL" -eq 0 ]; then
    echo "All tests passed."
    exit 0
fi
exit 1
