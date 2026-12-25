#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/baseline-pass.sh, bin/lib/review-baseline/worktree-entries.sh
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, security-code, delta-review, merge-incoming, credential, cc-fallback, confirm-target, pwsh-not-required
# #2929 security review: the security-code baseline through the REAL loop and review-code-codex (only the
# codex CLI is a mock). An unedited re-run is UNCHANGED and uses no round; a CC-fallback round records the
# version its --fallback-brief showed; the fallback input and `review-baseline confirm-target` leave out
# merge-incoming changes and name withheld paths (.env, an untracked symlink) without their content; an
# incoming path edited again stays in the input, and once recorded it is not sent again.
# TL3 gap: no real codex model and no real security-scanner subagent (its report is a fixture file); a
# native symlink is needed for the symlink checks (skipped where the platform cannot create one).
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
AGENTS_ROOT="$SCRIPT_CHECKOUT_ROOT"
SUITE_DIR="$AGENTS_ROOT/tests/bin/bin-codex-review-loop-security-code"
# shellcheck source=../lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh" || exit 1
# shellcheck source=bin-codex-review-loop-security-code/_lib.sh
. "$SUITE_DIR/_lib.sh" || exit 1
harness_isolate "$TMPDIR_BASE/iso"

HIGH_BODY="$TMPDIR_BASE/body-high.txt"
mk_body "$HIGH_BODY" "$(anchored HIGH - reviewed.txt 5 correctness 'unchecked input reaches the shell')"

# use_repo <name> — a fresh feature-branch repo (main + feature-test) for this case.
use_repo() { RL_REPO="$TMPDIR_BASE/$1"; mk_repo "$RL_REPO" 20; }
rec_file() { printf '%s/security-code-review-rounds.jsonl' "$(ctl_dir "$SID")"; }
nrows() { if [ -f "$(rec_file)" ]; then grep -c . "$(rec_file)"; else printf '0'; fi; }
# last_row <key> — field <key> of the last review-rounds row.
last_row() { node -e 'const l = require("fs").readFileSync(process.argv[1], "utf8").split(/\r?\n/).filter(Boolean).pop(); process.stdout.write(String(l ? JSON.parse(l)[process.argv[2]] : ""));' "$(rec_file)" "$1" 2>/dev/null; }
# rec_blob <path> — the blob of <path> in the security-code record ("" when absent).
rec_blob() { git -C "${RL_REPO:?}" rev-parse -q --verify "refs/agents-review/$SID/security-code${1:+:$1}" 2>/dev/null; }
# brief — one --fallback-brief run; FB_TEXT is the input file it names.
brief() {
    RL_EDIT=0 run_loop --fallback-brief
    local f
    f="$(printf '%s\n' "$LAST_OUT" | sed -n 's/^FALLBACK_INPUT=//p' | tr -d '\r' | head -n 1)"
    FB_TEXT="$(cat "${f:-$TMPDIR_BASE/no-input}" 2>/dev/null)"
}
# incoming <repo> <file> <text> — origin's default branch gains <file>; the feature branch merges it.
# The side commit is made in a linked worktree: the loop's own edit keeps the feature worktree dirty,
# so a checkout there would abort and the "incoming" commit would land on the feature branch instead.
incoming() {
    local side="$TMPDIR_BASE/side-$SID"
    git -C "${1:?}" worktree add -q -b side "$side" main
    printf '%s\n' "$3" > "$side/$2"
    git -C "${side:?}" add "$2"
    git -C "${side:?}" commit -q -m incoming
    git -C "${1:?}" update-ref refs/remotes/origin/main side
    git -C "${1:?}" symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main
    git -C "${1:?}" merge -q --no-edit side
    assert_eq "precondition: the incoming merge is a two-parent commit" "1" "$(git -C "${1:?}" rev-parse -q --verify HEAD^2 >/dev/null && echo 1 || echo 0)"
}

case_begin "unedited-rerun-is-unchanged-and-keeps-the-extra-delta" "bin/lib/codex-review-loop/baseline-pass.sh"
new_env
use_repo sc-unchanged
run_loop
assert_eq "precondition: round 1 approves" "0" "$LAST_RC"
assert_eq "precondition: round 1 is recorded" "1" "$([ -n "$(rec_blob)" ] && echo 1 || echo 0)"
RL_EDIT=0 run_loop
assert_contains "an unedited re-run prints UNCHANGED" "## Codex Review: UNCHANGED" "$LAST_OUT"
assert_eq "the unedited re-run keeps the last exit" "0" "$LAST_RC"
assert_eq "codex is not called" "empty" "$(file_state "$LAST_PROMPT")"
RL_EDIT=0 run_loop
assert_contains "a second unedited re-run is UNCHANGED too" "## Codex Review: UNCHANGED" "$LAST_OUT"
assert_eq "no round is added" "1" "$(nrows)"
run_loop
assert_eq "an edit after approval runs the extra delta" "0" "$LAST_RC"
assert_eq "the extra delta was not spent by the unchanged runs" "extra-delta" "$(last_row scope)"
assert_eq "the extra delta is the second row" "2" "$(nrows)"
case_end

case_begin "fallback-round-records-the-brief-version" "bin/lib/codex-review-loop/baseline-pass.sh"
new_env
use_repo sc-fallback
printf 'brief-time-2929\n' >> "$RL_REPO/reviewed.txt"
BRIEF_OID="$(git -C "${RL_REPO:?}" hash-object reviewed.txt)"
brief
assert_eq "the brief exits 0" "0" "$LAST_RC"
assert_contains "the fallback input shows the change" "brief-time-2929" "$FB_TEXT"
printf 'after-brief-2929\n' >> "$RL_REPO/reviewed.txt"
run_loop --prestaged-report "$SCAN_NONE" --prestaged-producer security-scanner --prestaged-exec PERFORMED
assert_eq "the fallback round (no --round) approves" "0" "$LAST_RC"
assert_eq "the fallback row is cc-fallback" "cc-fallback" "$(last_row source)"
assert_eq "the record holds the version the brief showed" "$BRIEF_OID" "$(rec_blob reviewed.txt)"
case_end

case_begin "fallback-input-and-confirm-target-leave-out-incoming-and-secrets" "bin/lib/review-baseline/worktree-entries.sh"
new_env
use_repo sc-withheld
RL_EXTRA=(--base-state RECORDED)
run_loop
assert_eq "precondition: round 1 is recorded" "0" "$LAST_RC"
incoming "$RL_REPO" c.txt incoming-2929
printf 'TOKEN=secret-env-2929\n' > "$RL_REPO/.env"
printf 'secret-link-2929\n' > "$TMPDIR_BASE/outside.txt"
MSYS=winsymlinks:nativestrict ln -s "$TMPDIR_BASE/outside.txt" "$RL_REPO/link.txt" 2>/dev/null
HAS_LINK=0
[ -L "$RL_REPO/link.txt" ] && HAS_LINK=1
printf 'own-edit-2929\n' >> "$RL_REPO/reviewed.txt"
brief
CT="$(cd "$RL_REPO" && HOME="$TMPDIR_BASE" node "$AGENTS_ROOT/bin/review-baseline" confirm-target --session "$SID" --format security-code --repo "$RL_REPO" --base-state RECORDED 2>&1)"
assert_contains "confirm-target reads the record" "recorded=1" "$CT"
for pair in "fallback input|$FB_TEXT" "confirm-target|$CT"; do
    name="${pair%%|*}"
    text="${pair#*|}"
    withheld="$(printf '%s\n' "$text" | grep -F 'Content not shown')"
    assert_contains "$name: the own edit is shown" "own-edit-2929" "$text"
    assert_not_contains "$name: the merge-incoming change is left out" "incoming-2929" "$text"
    assert_not_contains "$name: the .env content is never shown" "secret-env-2929" "$text"
    assert_contains "$name: .env is named as withheld" ".env" "$withheld"
    if [ "$HAS_LINK" = 1 ]; then
        assert_not_contains "$name: the symlink target content is never shown" "secret-link-2929" "$text"
        assert_contains "$name: the untracked symlink is named as withheld" "link.txt" "$withheld"
    else
        skip "$name: symlink checks (no native symlink on this platform)"
    fi
done
case_end

case_begin "incoming-path-edited-again-is-sent-then-recorded" "bin/lib/review-baseline/worktree-entries.sh"
new_env
use_repo sc-incoming
# Cap 5: round 3 must still CONTINUE (a HIGH at the cap round is the exit 6 terminal).
RL_CAP=5
RL_CODEX_BODY="$HIGH_BODY"
run_loop
assert_eq "precondition: round 1 is NON_APPROVED" "1" "$LAST_RC"
incoming "$RL_REPO" c.txt incoming-2929
printf 'own-on-incoming-2929\n' >> "$RL_REPO/c.txt"
brief
assert_contains "an unstaged edit of an incoming path keeps it in the input" "own-on-incoming-2929" "$FB_TEXT"
git -C "${RL_REPO:?}" checkout -q -- c.txt
run_loop
assert_eq "precondition: round 2 runs" "1" "$LAST_RC"
assert_not_contains "round 2 leaves the incoming change out" "incoming-2929" "$(cat "$LAST_PROMPT")"
assert_eq "round 2 records the incoming path at its current version" "$(git -C "${RL_REPO:?}" hash-object c.txt)" "$(rec_blob c.txt)"
run_loop
assert_eq "precondition: round 3 runs" "1" "$LAST_RC"
assert_contains "round 3 sends the own edit" "author edit $SID" "$(cat "$LAST_PROMPT")"
assert_not_contains "the recorded incoming path is not in the round 3 diff" "c.txt" "$(cat "$LAST_PROMPT")"
case_end

sc_finish
