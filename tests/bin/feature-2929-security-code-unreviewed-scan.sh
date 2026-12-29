#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/verdict-dispatch.sh, bin/lib/codex-review-loop/baseline-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, security-code, cc-fallback, dropped, pwsh-not-required
# #2929: a full scanner-only round whose scanner did not run (ABSENT) reviewed nothing: it never approves, records
# no version, leaves every changed path Dropped, and while a round is left asks for another one (#3373). A PARTIAL full
# round without an open concern approves what it read and leaves the rest Dropped.
# An ABSENT scanner that joins a codex round: feature-2929-security-code-absent-join.sh.
# TL3 gap: no real codex model and no real security-scanner subagent (its report is a fixture file).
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

wt_blob() { git -C "${RL_REPO:?}" hash-object reviewed.txt; }

case_begin "absent-full-round-continues-and-leaves-the-change-dropped" "bin/lib/codex-review-loop/verdict-dispatch.sh"
new_env
use_repo us-full
RL_CAP=5
printf 'own-edit\n' >> "${RL_REPO:?}/reviewed.txt"
brief
scanned "$SCAN_NONE" ABSENT
assert_eq "round 1 without a review asks for another round" "1" "$LAST_RC"
assert_eq "it is a full round" "round=1 scope=full" "round=$(last_row round) scope=$(last_row scope)"
assert_eq "no version is recorded" "" "$(rec_blob)"
assert_eq "the changed path is Dropped" "state=pending path=reviewed.txt" "$(dropped_state)"
RL_CODEX_BODY="$NONE_BODY"
RL_EDIT=0
run_loop
RL_EDIT=1
assert_eq "a codex round over the same tree approves" "0" "$LAST_RC"
assert_contains "it was sent the dropped change" "+own-edit" "$(cat "$LAST_PROMPT")"
assert_eq "its version is recorded" "$(wt_blob)" "$(rec_blob reviewed.txt)"
assert_eq "the Dropped record is gone" "state=none" "$(dropped_state)"
case_end

case_begin "partial-full-round-approves-only-what-was-read" "bin/lib/codex-review-loop/verdict-dispatch.sh"
new_env
use_repo us-partial
printf 'own-edit\n' >> "${RL_REPO:?}/reviewed.txt"
# One file is over the limit, so no input shows it.
seq 1 400 > "$RL_REPO/unread.txt"
git -C "${RL_REPO:?}" add unread.txt
export CODEX_REVIEW_MAX_DIFF_LINES=60
brief
unset CODEX_REVIEW_MAX_DIFF_LINES
scanned "$SCAN_NONE" PARTIAL
assert_eq "a PARTIAL full round without findings approves" "0" "$LAST_RC"
assert_eq "it is a full round" "full" "$(last_row scope)"
assert_eq "it records the version it showed" "$(wt_blob)" "$(rec_blob reviewed.txt)"
assert_eq "it records no version of the unread file" "" "$(rec_blob unread.txt)"
assert_eq "the unread file is Dropped" "state=pending path=unread.txt" "$(dropped_state)"
case_end

sc_finish
