#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/baseline-pass.sh, bin/lib/review-baseline/worktree-entries.sh
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, security-code, delta-review, dropped-pending, extra-delta, pwsh-not-required
# #2929 Step 19: a path the diff budget dropped is sent again by an unedited re-run while a round is left,
# is forgotten once no diff is left, and waits for the accept exit after the extra delta. The REAL loop and
# review-code-codex run; only the codex CLI is a mock.
# Split from feature-2929-security-code-baseline.sh to keep each file inside the test-time budget.
# TL3 gap: no real codex model reads the re-sent diff.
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

rec_file() { printf '%s/security-code-review-rounds.jsonl' "$(ctl_dir "$SID")"; }
nrows() { if [ -f "$(rec_file)" ]; then grep -c . "$(rec_file)"; else printf '0'; fi; }
# last_row <key> — field <key> of the last review-rounds row.
last_row() { node -e 'const l = require("fs").readFileSync(process.argv[1], "utf8").split(/\r?\n/).filter(Boolean).pop(); process.stdout.write(String(l ? JSON.parse(l)[process.argv[2]] : ""));' "$(rec_file)" "$1" 2>/dev/null; }
bl() { (cd "$RL_REPO" && HOME="$TMPDIR_BASE" node "$AGENTS_ROOT/bin/review-baseline" "$1" --session "$SID" --format security-code --repo "$RL_REPO" "${@:2}") 2>&1; }
dropped_state() { bl dropped-show | tr '\n' ' ' | sed 's/ $//'; }
over_flag() { node -e 'try { process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).over_limit === true ? "true" : "not-set"); } catch (_) { process.stdout.write("no-record"); }' "$(ctl_dir "$SID")/security-code-review-dropped.json"; }
# round_dropping_big <repo-name> — round 1 over a fresh repo; the diff budget has no room for big.txt.
round_dropping_big() {
    local i
    RL_REPO="$TMPDIR_BASE/$1"
    mk_repo "$RL_REPO" 20
    for ((i = 0; i < 400; i++)); do printf 'bigdrop line %s\n' "$i"; done > "$RL_REPO/big.txt"
    git -C "${RL_REPO:?}" add big.txt
    export CODEX_REVIEW_MAX_DIFF_LINES=60
    run_loop
    unset CODEX_REVIEW_MAX_DIFF_LINES
}

case_begin "code-dropped-path-is-resent-then-forgotten-without-a-diff" "bin/lib/codex-review-loop/baseline-pass.sh"
new_env
RL_CAP=4
RL_CODEX_BODY="$HIGH_BODY"
round_dropping_big sc-dropped
assert_eq "precondition: round 1 is NON_APPROVED" "1" "$LAST_RC"
assert_eq "precondition: big.txt is Dropped" "state=pending path=big.txt" "$(dropped_state)"
assert_eq "a partly sent diff is not over_limit" "not-set" "$(over_flag)"
assert_eq "the row carries the loop's --cap value" "4" "$(last_row cap)"
RL_EDIT=0 run_loop
assert_contains "the unedited re-run sends the Dropped path" "bigdrop line 0" "$(cat "$LAST_PROMPT")"
assert_eq "the re-run before approval is a delta round" "delta" "$(last_row scope)"
assert_eq "the sent path leaves the Dropped record" "state=none" "$(dropped_state)"
LAST="$LAST_RC"
bl dropped-write --paths big.txt --round 3 --scope delta >/dev/null
bl scope >/dev/null
assert_eq "review-baseline scope keeps the Dropped record" "state=pending path=big.txt" "$(dropped_state)"
RL_EDIT=0 run_loop
assert_contains "no diff left is UNCHANGED" "## Codex Review: UNCHANGED" "$LAST_OUT"
assert_eq "no diff left returns the previous verdict" "$LAST" "$LAST_RC"
assert_eq "no diff left never calls codex" "empty" "$(file_state "$LAST_PROMPT")"
assert_eq "no diff left adds no round" "2" "$(nrows)"
assert_eq "no diff left removes the Dropped record" "state=none" "$(dropped_state)"
case_end

case_begin "code-dropped-path-after-approval-has-one-extra-delta" "bin/lib/codex-review-loop/baseline-pass.sh"
new_env
round_dropping_big sc-dropped-extra
assert_eq "precondition: round 1 approves" "0" "$LAST_RC"
RL_EDIT=0 run_loop
assert_contains "the unedited re-run after approval sends the Dropped path" "bigdrop line 0" "$(cat "$LAST_PROMPT")"
assert_eq "the re-run after approval is the extra delta" "extra-delta" "$(last_row scope)"
printf 'late edit\n' >> "$RL_REPO/big.txt"
bl dropped-write --paths big.txt --round 3 --scope extra-delta >/dev/null
RL_EDIT=0 run_loop
assert_eq "a Dropped path after the extra delta is exit 2" "2" "$LAST_RC"
assert_eq "codex is not called after the extra delta" "empty" "$(file_state "$LAST_PROMPT")"
assert_eq "the Dropped record waits for the accept exit" "state=pending path=big.txt" "$(dropped_state)"
case_end

sc_finish
