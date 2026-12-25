#!/usr/bin/env bash
# tests/bin/feature-2929-loop-gaps/_race.sh
# Tests: bin/lib/review-baseline/worktree-entries.sh
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, race, test-infrastructure, pwsh-not-required
# An edit that lands inside a security-code round, right after the diff was taken. Sourced after the
# bin-codex-review-loop-security-code _lib.sh and _baseline-lib.sh; needs their run_loop and TMPDIR_BASE.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "_race.sh: source only" >&2; exit 1; fi
export WORKFLOW_STATE_DIR="$WORKFLOW_STATE_DIR" WORKFLOW_PLANS_DIR="$WORKFLOW_PLANS_DIR"

# The wrapper adds the line to RACE_TARGET right after the first `git diff` whose patch shows an added RACE_WHEN.
RACE_LINE='edited after the diff was taken'
REAL_GIT="$(command -v git)"
mkdir -p "$TMPDIR_BASE/race-bin"
{
    printf '#!/usr/bin/env bash\nREAL_GIT=%q\nRACE_LINE=%q\n' "$REAL_GIT" "$RACE_LINE"
    cat <<'WRAP'
case " $* " in *" diff "*) ;; *) exec "$REAL_GIT" "$@" ;; esac
[ -n "${RACE_TARGET:-}" ] && [ ! -e "$RACE_FIRED" ] || exec "$REAL_GIT" "$@"
out="$(mktemp)"
"$REAL_GIT" "$@" > "$out"
rc=$?
if grep -aq -- "^+.*$RACE_WHEN" "$out"; then printf '%s\n' "$RACE_LINE" >> "$RACE_TARGET"; : > "$RACE_FIRED"; fi
cat "$out"
rm -f "$out"
exit "$rc"
WRAP
} > "$TMPDIR_BASE/race-bin/git"
chmod +x "$TMPDIR_BASE/race-bin/git"

# racing_round <file> — one round in which <file> is edited after the diff of reviewed.txt was taken.
racing_round() {
    export RACE_TARGET="$RL_REPO/$1" RACE_FIRED="$TMPDIR_BASE/fired-$SID" RACE_WHEN="author edit $SID"
    RL_PATH="$TMPDIR_BASE/race-bin:$FULL_PATH" run_loop
    unset RACE_TARGET
    assert_eq "precondition: the edit came during the round" "present 1" "$([ -e "$RACE_FIRED" ] && echo present) $(grep -cxF -- "$RACE_LINE" "$RL_REPO/$1")"
    assert_eq "precondition: the round is recorded" "1" "$LAST_RC"
    assert_not_contains "precondition: the reviewer was not shown the edit" "$RACE_LINE" "$(cat "$LAST_PROMPT")"
}
# assert_edit_not_recorded_then_sent <file> — the record lacks the racing edit and the next round shows it.
# A record without <file> passes the first half: nothing of it then counts as reviewed.
assert_edit_not_recorded_then_sent() {
    local blob
    blob="$(rec_blob "$1")"
    assert_eq "the recorded version of $1 is without the edit" "0" "$(git -C "${RL_REPO:?}" cat-file -p "${blob:-none}" 2>/dev/null | grep -cxF -- "$RACE_LINE")"
    RL_EDIT=0 run_loop
    assert_contains "the next round sends the edit" "+$RACE_LINE" "$(cat "$LAST_PROMPT")"
}
