#!/bin/bash
# Tests: bin/review-code-codex, bin/lib/review-code-codex/priority-collect.sh
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, delta-review, codex, review, merge-incoming, credential, exit-11, pwsh-not-required
# #2929 Steps 2/9: --baseline-tree/--baseline-head/--scope-out send only the change since the recorded
# tree, minus merge-incoming changes; the scope-out lines carry ADOPTED/DROPPED/WITHHELD + path (detail plan).
# A hash-object failure ends as "## Codex Review: FAILED-BASELINE" (loop exit 11: feature-2929-run-loop-delta.sh).
# TL3 gap: no real codex model runs (the mock records the prompt); between rounds the scope-out -> sent.json
# step is a fixture script (the record itself is the real review-baseline); a hash-object failure is forced by a git shim.
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh"
. "$AGENTS_ROOT/tests/bin/feature-review-code-codex/_lib.sh"
. "$AGENTS_ROOT/tests/bin/feature-review-code-codex/path-priority/helpers.sh"
harness_isolate "$TMPDIR_BASE/iso"
export TEST_FIXTURE_GROUP=feature-2929-code-delta
unset CLAUDE_CODE_SESSION_ID
pp_install_capturing_mock
PP_ENV=()
SCOPE_OUT="$TMPDIR_BASE/scope-out.txt"
REAL_GIT="$(command -v git)"

body() { pp_diff_body "$PP_CAPTURE"; }
# delta_run <repo> <tree> <head> [args...] — one delta review; the prompt is left in $PP_CAPTURE.
delta_run() {
    local repo="$1" tree="$2" head="$3"
    shift 3
    rm -f "$SCOPE_OUT"
    pp_exec "$repo" --base main --baseline-tree "$tree" --baseline-head "$head" --scope-out "$SCOPE_OUT" "$@"
}
scope_has() { grep -iE "$1" "$SCOPE_OUT" 2>/dev/null | grep -qF -- "$2"; }
# record_scope_out <repo> <sid> <tree> <head> — what the loop does between rounds (Steps 3/6): the
# scope-out (one "<kind>\t<path>[\t<oid>]" line each; assumed field order, kind may carry CP_) becomes
# security-code-review-sent.json, then the real `review-baseline record --from-sent` writes the ref.
record_scope_out() {
    [ -f "$SCOPE_OUT" ] || { echo "record_scope_out: the reviewer wrote no scope-out" >&2; return 1; }
    node "$AGENTS_ROOT/tests/bin/feature-2929-code-delta/scope-out-to-sent.js" "$AGENTS_ROOT" "$2" "$SCOPE_OUT" "$3" "$4" || return 1
    (cd "${1:?}" && AGENTS_MAIN_ROOT="$AGENTS_ROOT" node "$AGENTS_ROOT/bin/review-baseline" record --from-sent --session "$2" --format security-code)
}
# feature_repo <name> — main holds README.md; the feature branch commits a.txt and b.txt.
feature_repo() {
    local R
    R="$(pp_new_repo "$1")"
    pp_gen "${R:?}/a.txt" 10 alpha
    pp_gen "${R:?}/b.txt" 10 bravo
    git -C "${R:?}" add a.txt b.txt
    git -C "${R:?}" commit -q -m feature
    printf '%s' "$R"
}

case_begin "delta-chunk-is-the-change-since-the-recorded-tree" "bin/lib/review-code-codex/priority-collect.sh"
R="$(feature_repo cd1)"
TREE="$(git -C "${R:?}" rev-parse 'HEAD^{tree}')"
HEAD1="$(git -C "${R:?}" rev-parse HEAD)"
printf 'delta-line-2929\n' >> "$R/a.txt"
pp_exec "$R" --base main
if pp_has_fixed "$(body)" "b.txt"; then pass "precondition: the full review carries b.txt (changed vs main)"; else fail "precondition: the full review carries b.txt"; fi
delta_run "$R" "$TREE" "$HEAD1"
B="$(body)"
if pp_has_fixed "$B" "+delta-line-2929"; then pass "the delta carries the edit since the record"; else fail "the delta carries the edit since the record"; fi
if pp_has_fixed "$B" "b.txt"; then fail "the delta omits b.txt (unchanged since the record)"; else pass "the delta omits b.txt (unchanged since the record)"; fi
if pp_has_fixed "$B" "+alpha line 0"; then fail "the delta omits a.txt lines already reviewed"; else pass "the delta omits a.txt lines already reviewed"; fi
if scope_has adopted a.txt; then pass "scope-out lists a.txt as adopted"; else fail "scope-out lists a.txt as adopted"; fi
case_end

case_begin "merge-incoming-change-is-excluded-from-the-delta" "bin/lib/review-code-codex/priority-collect.sh"
R="$(feature_repo cd2)"
TREE="$(git -C "${R:?}" rev-parse 'HEAD^{tree}')"
HEAD1="$(git -C "${R:?}" rev-parse HEAD)"
# #3193 D5: only a merge reachable from origin's default ref is incoming. origin/main moves ahead to the
# c.txt commit while the local main stays behind, so --base main alone still shows c.txt in a full review.
git -C "${R:?}" checkout -q -b side main
printf 'incoming-2929\n' > "$R/c.txt"
git -C "${R:?}" add c.txt
git -C "${R:?}" commit -q -m incoming
git -C "${R:?}" update-ref refs/remotes/origin/main side
git -C "${R:?}" symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main
git -C "${R:?}" checkout -q feature-cd2
git -C "${R:?}" merge -q --no-edit side
printf 'own-edit-2929\n' >> "$R/a.txt"
pp_exec "$R" --base main
if pp_has_fixed "$(body)" "incoming-2929"; then pass "precondition: the full review carries the merged-in c.txt"; else fail "precondition: the full review carries the merged-in c.txt"; fi
delta_run "$R" "$TREE" "$HEAD1"
B="$(body)"
if pp_has_fixed "$B" "+own-edit-2929"; then pass "the session's own edit is in the delta"; else fail "the session's own edit is in the delta"; fi
if pp_has_fixed "$B" "incoming-2929"; then fail "the merged-in c.txt is excluded"; else pass "the merged-in c.txt is excluded"; fi
case_end

case_begin "dropped-path-reappears-in-the-next-delta" "bin/lib/review-code-codex/priority-collect.sh"
R="$(feature_repo cd3)"
TREE="$(git -C "${R:?}" rev-parse 'HEAD^{tree}')"
HEAD1="$(git -C "${R:?}" rev-parse HEAD)"
printf 'small-edit-2929\n' >> "$R/a.txt"
pp_gen "$R/big.txt" 400 bigdrop
git -C "${R:?}" add big.txt
PP_ENV=(CODEX_REVIEW_MAX_DIFF_LINES=60)
delta_run "$R" "$TREE" "$HEAD1"
PP_ENV=()
if pp_has_fixed "$(body)" "bigdrop line 0"; then fail "precondition: big.txt is past the budget"; else pass "precondition: big.txt is past the budget"; fi
if scope_has dropped big.txt; then pass "scope-out lists big.txt as dropped"; else fail "scope-out lists big.txt as dropped"; fi
# The real record from this round's scope-out: the sent a.txt advances, the dropped big.txt does not.
if record_scope_out "$R" f2929-cd3 "$TREE" "$HEAD1"; then pass "review-baseline record --from-sent accepts the scope-out"; else fail "review-baseline record --from-sent accepts the scope-out"; fi
TREE2="$(git -C "${R:?}" rev-parse -q --verify 'refs/agents-review/f2929-cd3/security-code^{tree}' 2>/dev/null)"
if [ -n "$TREE2" ] && ! git -C "${R:?}" cat-file -e "$TREE2:big.txt" 2>/dev/null; then pass "the record leaves the dropped big.txt out"; else fail "the record leaves the dropped big.txt out (tree: ${TREE2:-none})"; fi
delta_run "$R" "${TREE2:-$TREE}" "$HEAD1"
B="$(body)"
if pp_has_fixed "$B" "bigdrop line 0"; then pass "the dropped big.txt is in the next delta"; else fail "the dropped big.txt is in the next delta"; fi
if pp_has_fixed "$B" "+small-edit-2929"; then fail "the sent a.txt edit is not sent again"; else pass "the sent a.txt edit is not sent again"; fi
case_end

case_begin "withheld-path-is-named-only" "bin/lib/review-code-codex/priority-collect.sh"
R="$(feature_repo cd4)"
TREE="$(git -C "${R:?}" rev-parse 'HEAD^{tree}')"
HEAD1="$(git -C "${R:?}" rev-parse HEAD)"
printf 'TOKEN=secret-value-2929\n' > "$R/.env"
git -C "${R:?}" add -f .env
printf 'visible-2929\n' >> "$R/a.txt"
delta_run "$R" "$TREE" "$HEAD1"
if pp_has_fixed "$(cat "$PP_CAPTURE" 2>/dev/null)" "secret-value-2929"; then fail "the .env content never reaches the prompt"; else pass "the .env content never reaches the prompt"; fi
if pp_has_fixed "$(body)" "+visible-2929"; then pass "the ordinary edit is reviewed"; else fail "the ordinary edit is reviewed"; fi
if scope_has withheld .env; then pass "scope-out names .env as withheld"; else fail "scope-out names .env as withheld"; fi
if pp_has_fixed "$PP_OUT_TEXT" ".env"; then pass "stdout names the withheld .env"; else fail "stdout names the withheld .env"; fi
case_end

case_begin "hash-object-failure-fails-the-whole-delta" "bin/lib/review-code-codex/priority-collect.sh"
R="$(feature_repo cd5)"
TREE="$(git -C "${R:?}" rev-parse 'HEAD^{tree}')"
HEAD1="$(git -C "${R:?}" rev-parse HEAD)"
printf 'unhashable-2929\n' >> "$R/a.txt"
SHIM="$TMPDIR_BASE/git-shim"
mkdir -p "$SHIM"
printf '#!/usr/bin/env bash\nfor a in "$@"; do [ "$a" = hash-object ] && { echo "shim: hash-object refused" >&2; exit 128; }; done\nexec "%s" "$@"\n' "$REAL_GIT" > "$SHIM/git"
chmod +x "$SHIM/git"
rm -f "$SCOPE_OUT" "$PP_CAPTURE"
PP_RC=0
(cd "$R" && _timeout env -u CODEX_REVIEW_MAX_DIFF_LINES PATH="$SHIM:$MOCK_BIN:$PATH" HOME="$TMPDIR_BASE" bash "$SCRIPT" --base main --baseline-tree "$TREE" --baseline-head "$HEAD1" --scope-out "$SCOPE_OUT") >"$PP_STDOUT" 2>"$PP_STDERR" || PP_RC=$?
OUT="$(cat "$PP_STDOUT")"
if pp_has_fixed "$OUT" "## Codex Review: FAILED-BASELINE"; then pass "a hash-object failure is FAILED-BASELINE"; else fail "a hash-object failure is FAILED-BASELINE — got: $(printf '%s' "$OUT" | head -3)"; fi
if [ -f "$PP_CAPTURE" ]; then fail "codex is never called when an entry cannot be hashed"; else pass "codex is never called when an entry cannot be hashed"; fi
if [ "$PP_RC" = 0 ]; then pass "the reviewer keeps its exit-0 contract"; else fail "the reviewer keeps its exit-0 contract (rc=$PP_RC)"; fi
case_end

rcc_finish
