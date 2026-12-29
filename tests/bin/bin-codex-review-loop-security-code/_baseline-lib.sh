#!/usr/bin/env bash
# tests/bin/bin-codex-review-loop-security-code/_baseline-lib.sh
# Tests: bin/lib/codex-review-loop/baseline-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, security-code, test-infrastructure, pwsh-not-required
# Reviewed-version helpers of tests/bin/feature-2929-security-code-*.sh; sourced after _lib.sh.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "_baseline-lib.sh: source only" >&2; exit 1; fi
# _lib.sh pinned both under $TMPDIR_BASE; re-export the same values so the isolation gate sees the pin.
export WORKFLOW_STATE_DIR="$WORKFLOW_STATE_DIR" WORKFLOW_PLANS_DIR="$WORKFLOW_PLANS_DIR"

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
bl() { (cd "$RL_REPO" && HOME="$TMPDIR_BASE" node "$AGENTS_ROOT/bin/review-baseline" "$1" --session "$SID" --format security-code --repo "$RL_REPO" "${@:2}") 2>&1; }
dropped_state() { bl dropped-show | tr '\n' ' ' | sed 's/ $//'; }

# brief — one --fallback-brief run; FB_TEXT is the input file it names.
brief() {
    RL_EDIT=0 run_loop --fallback-brief
    local f
    f="$(printf '%s\n' "$LAST_OUT" | sed -n 's/^FALLBACK_INPUT=//p' | tr -d '\r' | head -n 1)"
    FB_TEXT="$(cat "${f:-$TMPDIR_BASE/no-input}" 2>/dev/null)"
}
# scanned <report> [exec] — the fallback round: the scanner's report enters the loop with no --round.
scanned() { run_loop --prestaged-report "$1" --prestaged-producer security-scanner --prestaged-exec "${2:-PERFORMED}"; }

# advance_main <repo> <file> <text> — origin's default branch gains <file>.
# The side commit is made in a linked worktree: the loop's own edit keeps the feature worktree dirty,
# so a checkout there would abort and the "incoming" commit would land on the feature branch instead.
advance_main() {
    local side="$TMPDIR_BASE/side-$SID"
    git -C "${1:?}" worktree add -q -b side "$side" main
    printf '%s\n' "$3" > "$side/$2"
    git -C "${side:?}" add "$2"
    git -C "${side:?}" commit -q -m incoming
    git -C "${1:?}" update-ref refs/remotes/origin/main side
    git -C "${1:?}" symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main
}
# incoming <repo> <file> <text> — advance_main, then the feature branch merges it.
incoming() {
    advance_main "$@"
    git -C "${1:?}" merge -q --no-edit side
    assert_eq "precondition: the incoming merge is a two-parent commit" "1" "$(git -C "${1:?}" rev-parse -q --verify HEAD^2 >/dev/null && echo 1 || echo 0)"
}
