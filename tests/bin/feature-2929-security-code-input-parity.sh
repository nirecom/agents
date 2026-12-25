#!/usr/bin/env bash
# Tests: bin/lib/review-code-codex/input-out.sh, bin/lib/codex-review-loop/baseline-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, security-code, cc-fallback, delta-review, merge-incoming, pwsh-not-required
# #2929 security review C2: from one state the codex round and the scanner's FALLBACK_INPUT carry the same
# paths, in a full round and in a delta one, and neither carries a path that only a merge brought in.
# The REAL loop and review-code-codex run; only the codex CLI is a mock.
# Split from feature-2929-security-code-fallback-input.sh to keep each file inside the test-time budget.
# TL3 gap: no real codex model and no real security-scanner subagent reads either input.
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

# path_set <text> — the sorted paths whose diff the text carries.
path_set() { printf '%s\n' "$1" | sed -n 's#^diff --git a/.* b/##p' | sort -u | tr '\n' ' ' | sed 's/ $//'; }
# hunks <text> — the file line and the hunk lines of every diff the text carries.
hunks() { printf '%s\n' "$1" | awk '/^diff --git /{print; h = 0; next} /^@@ /{h = 1} h && /^[-+ @\\]/{print; next} {h = 0}'; }

case_begin "codex-round-and-brief-carry-the-same-paths" "bin/lib/codex-review-loop/baseline-pass.sh"
new_env
use_repo fi-same
RL_CAP=5
RL_CODEX_BODY="$HIGH_BODY"
RL_EXTRA=(--base-state RECORDED)
incoming "$RL_REPO" c1.txt incoming-one
printf 'untracked\n' > "$RL_REPO/new.txt"
brief
FULL_FB="$(path_set "$FB_TEXT")"
FULL_HUNKS="$(hunks "$FB_TEXT")"
RL_EDIT=0 run_loop
assert_eq "precondition: the codex round 1 runs" "1" "$LAST_RC"
assert_eq "precondition: it is a full round" "full" "$(last_row scope)"
assert_eq "full: the brief carries the own paths, not the merged-in one" "new.txt reviewed.txt" "$FULL_FB"
assert_eq "full: the codex prompt carries the same paths" "$FULL_FB" "$(path_set "$(cat "$LAST_PROMPT")")"
assert_contains "full: the hunks carry the own change" "+untracked" "$FULL_HUNKS"
assert_eq "full: the codex prompt carries the same hunks" "$FULL_HUNKS" "$(hunks "$(cat "$LAST_PROMPT")")"
git -C "${RL_REPO:?}" add new.txt
git -C "${RL_REPO:?}" commit -q -m own
printf 'incoming-two\n' > "$TMPDIR_BASE/side-$SID/c2.txt"
git -C "${TMPDIR_BASE:?}/side-${SID:?}" add c2.txt
git -C "${TMPDIR_BASE:?}/side-${SID:?}" commit -q -m incoming-two
git -C "${RL_REPO:?}" update-ref refs/remotes/origin/main side
git -C "${RL_REPO:?}" merge -q --no-edit side
assert_eq "precondition: c2.txt is merged in" "present" "$(file_state "$RL_REPO/c2.txt")"
printf 'second\n' >> "$RL_REPO/new.txt"
printf 'later\n' > "$RL_REPO/later.txt"
brief
DELTA_FB="$(path_set "$FB_TEXT")"
DELTA_HUNKS="$(hunks "$FB_TEXT")"
RL_EDIT=0 run_loop
assert_eq "precondition: round 2 is a delta" "delta" "$(last_row scope)"
assert_eq "delta: the brief carries the paths changed since round 1 only" "later.txt new.txt" "$DELTA_FB"
assert_eq "delta: the codex prompt carries the same paths" "$DELTA_FB" "$(path_set "$(cat "$LAST_PROMPT")")"
assert_contains "delta: the hunks carry the edit" "+second" "$DELTA_HUNKS"
assert_not_contains "delta: the reviewed line is not an added line again" "+untracked" "$DELTA_HUNKS"
assert_eq "delta: the codex prompt carries the same hunks" "$DELTA_HUNKS" "$(hunks "$(cat "$LAST_PROMPT")")"
case_end

sc_finish
