#!/usr/bin/env bash
# Tests: bin/lib/review-code-codex/input-out.sh, bin/lib/codex-review-loop/fallback-input.sh
# Tags: TL2, scope:issue-specific, issue-2929, issue-3373, review-baseline, security-code, cc-fallback, review-groups, pwsh-not-required
# The scanner's input files: several groups (#3373), only a file over the limit, no codex CLI on PATH, and a change that shows nothing.
# What the budget leaves out: feature-2929-security-code-fallback-input.sh.
# TL3 gap: no real codex model and no real security-scanner subagent (its report is a fixture file).
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
AGENTS_ROOT="$SCRIPT_CHECKOUT_ROOT"
SUITE_DIR="$AGENTS_ROOT/tests/bin/bin-codex-review-loop-security-code"
# shellcheck source=../lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh" || exit 1
# shellcheck source=bin-codex-review-loop-security-code/_lib.sh
. "$SUITE_DIR/_lib.sh" || exit 1
harness_isolate "$TMPDIR_BASE/iso"
# shellcheck source=bin-codex-review-loop-security-code/_baseline-lib.sh
. "$SUITE_DIR/_baseline-lib.sh" || exit 1

# #3373: a diff that codex would get in groups reaches the scanner in groups too, and leaves nothing out.
case_begin "a-diff-of-several-groups-is-handed-out-in-groups" "bin/lib/codex-review-loop/fallback-input.sh"
new_env
use_repo fi-groups
RL_CAP=5
RL_EXTRA=(--base-state RECORDED)
for f in one two three; do for i in $(seq 1 40); do printf '%s-%s\n' "$f" "$i"; done > "$RL_REPO/$f.txt"; done
git -C "${RL_REPO:?}" add one.txt two.txt three.txt
export CODEX_REVIEW_MAX_DIFF_LINES=60
brief
unset CODEX_REVIEW_MAX_DIFF_LINES
assert_eq "three files of 40 lines over a limit of 60 need three groups or more" "yes" "$([ "$FB_GROUPS" -ge 3 ] && echo yes || echo "no: $FB_GROUPS")"
for f in one two three; do assert_eq "$f.txt is shown to its last line in exactly one input" "1" "$(printf '%s' "$FB_TEXT" | grep -cxF "+$f-40")"; done
assert_not_contains "nothing is left out" "Dropped, not shown" "$FB_TEXT"
scanned "$SCAN_NONE" COMPLETE
assert_eq "no path is pending" "0 state=none" "$LAST_RC $(dropped_state)"
case_end

# #3337: a file over the limit is never cut; the input leaves it out whole and names it.
case_begin "single-path-over-budget-is-dropped-whole" "bin/lib/review-code-codex/input-out.sh"
new_env
use_repo fi-cut
RL_CAP=5
RL_EXTRA=(--base-state RECORDED)
for i in $(seq 1 400); do printf 'cutline %s\n' "$i"; done >> "$RL_REPO/reviewed.txt"
export CODEX_REVIEW_MAX_DIFF_LINES=60
brief
unset CODEX_REVIEW_MAX_DIFF_LINES
assert_eq "the brief is written" "0" "$LAST_RC"
assert_contains "the input names the path over the limit" "Dropped, not shown (1): reviewed.txt" "$FB_TEXT"
assert_not_contains "no part of its diff is shown" "cutline" "$FB_TEXT"
scanned "$SCAN_NONE"
assert_eq "a path that is not shown makes the round PARTIAL" "PARTIAL" "$(staging_field "$(delta_file "$PLANS" "$SID" 1 security-scanner)" 5)"
assert_eq "it is pending for the next round" "state=pending path=reviewed.txt" "$(dropped_state)"
case_end

case_begin "brief-needs-no-codex-cli" "bin/lib/review-code-codex/input-out.sh"
new_env
use_repo fi-nocodex
RL_PATH="$NO_CODEX_PATH"
assert_eq "precondition: no codex on PATH" "absent" "$(PATH="$RL_PATH"; command -v codex >/dev/null 2>&1 && echo present || echo absent)"
printf 'no-codex-edit\n' >> "$RL_REPO/reviewed.txt"
brief
assert_eq "the brief exits 0" "0" "$LAST_RC"
assert_contains "the input shows the change" "no-codex-edit" "$FB_TEXT"
scanned "$SCAN_NONE"
assert_eq "the round completes on it" "0" "$LAST_RC"
assert_eq "its version is recorded" "$(git -C "${RL_REPO:?}" hash-object reviewed.txt)" "$(rec_blob reviewed.txt)"
case_end

case_begin "group-inputs-without-a-change-say-so" "bin/lib/review-code-codex/input-out.sh"
new_env
use_repo fi-empty
printf 'TOKEN=secret-2929\n' > "$RL_REPO/.env"
for row in "with a withheld path only|.env" "with no change at all|"; do
    [ -n "${row#*|}" ] || rm -f "${RL_REPO:?}/.env"
    IN="$TMPDIR_BASE/group-inputs"
    rm -rf "${IN:?}"
    mkdir "$IN"
    (cd "$RL_REPO" && PATH="$NO_CODEX_PATH" HOME="$TMPDIR_BASE" bash "$CODEX_BIN" --repo-root "$RL_REPO" --base HEAD --base-state RECORDED --group-inputs-out "$IN") >/dev/null 2>&1
    TEXT="$(find "$IN" -type f -exec cat {} + 2>/dev/null)"
    assert_contains "${row%%|*}: it says there is no change to show" "(no change to show)" "$TEXT"
    # An empty text would pass the checks for what must not be there.
    [ -n "$TEXT" ] || continue
    assert_not_contains "${row%%|*}: no secret content" "secret-2929" "$TEXT"
    if [ -n "${row#*|}" ]; then
        assert_contains "${row%%|*}: the path is named with the Read ban" ".env" "$(printf '%s\n' "$TEXT" | grep -F 'do not Read')"
    else
        assert_not_contains "${row%%|*}: nothing is withheld" "do not Read" "$TEXT"
    fi
done
case_end

sc_finish
