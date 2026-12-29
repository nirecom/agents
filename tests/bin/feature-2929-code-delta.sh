#!/bin/bash
# Tests: bin/review-code-codex, bin/lib/review-code-codex/priority-collect.sh
# Tags: TL2, scope:issue-specific, issue-2929, issue-3325, review-baseline, delta-review, codex, review, merge-incoming, rebase, fast-forward, credential, exit-11, pwsh-not-required
# #2929 Steps 2/9: --baseline-tree/--baseline-head/--scope-out send only the change since the recorded
# tree, minus what main brought in by a merge, a rebase or a fast-forward (#3325); the scope-out lines carry
# ADOPTED/DROPPED/WITHHELD + path (detail plan).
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
# feature_repo <name> — main holds README.md; the feature branch commits a.txt and b.txt. A copy of one
# template, so no case pays for the git calls that build it.
TEMPLATE="$(pp_new_repo template)"
pp_gen "${TEMPLATE:?}/a.txt" 10 alpha
pp_gen "${TEMPLATE:?}/b.txt" 10 bravo
git -C "${TEMPLATE:?}" add a.txt b.txt
git -C "${TEMPLATE:?}" commit -q -m feature
feature_repo() {
    cp -Rp "$TEMPLATE" "$TMPDIR_BASE/$1"
    printf '%s' "$TMPDIR_BASE/$1"
}
# move_main <repo> <name> — origin/main moves ahead to a c.txt commit while the local main stays behind, so
# --base main alone still shows c.txt. #3193 D5: only what origin's default ref reaches is incoming.
# #3325: the commit is made in a linked worktree, since one made in <repo> would count as the branch's own.
move_main() {
    local side="$TMPDIR_BASE/side-$2"
    git -C "${1:?}" worktree add -q -b side "$side" main
    printf 'incoming-line\n' > "$side/c.txt"
    git -C "${side:?}" add c.txt
    git -C "${side:?}" commit -q -m incoming
    git -C "${1:?}" update-ref refs/remotes/origin/main side
    git -C "${1:?}" symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main
}
# assert_main_left_out <repo> <tree> <head> — the delta since the record shows the own edit, never main's c.txt.
assert_main_left_out() {
    local b
    if pp_has_fixed "$(git -C "$1" diff main)" "+incoming-line"; then pass "precondition: the change against main carries c.txt"; else fail "precondition: the change against main carries c.txt"; fi
    delta_run "$1" "$2" "$3"
    b="$(body)"
    if pp_has_fixed "$b" "+own-edit"; then pass "the branch's own edit is in the delta"; else fail "the branch's own edit is in the delta"; fi
    if pp_has_fixed "$b" "incoming-line"; then fail "main's c.txt is left out of the delta"; else pass "main's c.txt is left out of the delta"; fi
    if [ "$(awk -F'\t' '$2 == "c.txt" { print $1 }' "$SCOPE_OUT")" = INCOMING ]; then pass "scope-out lists c.txt as incoming only"; else fail "scope-out lists c.txt as incoming only — got: $(cat "$SCOPE_OUT")"; fi
    if scope_has '^adopted' a.txt; then pass "scope-out lists a.txt as adopted"; else fail "scope-out lists a.txt as adopted"; fi
}

case_begin "delta-chunk-is-the-change-since-the-recorded-tree" "bin/lib/review-code-codex/priority-collect.sh"
R="$(feature_repo cd1)"
TREE="$(git -C "${R:?}" rev-parse 'HEAD^{tree}')"
HEAD1="$(git -C "${R:?}" rev-parse HEAD)"
printf 'delta-line-2929\n' >> "$R/a.txt"
if pp_has_fixed "$(git -C "$R" diff main)" "b.txt"; then pass "precondition: the change against main carries b.txt"; else fail "precondition: the change against main carries b.txt"; fi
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
move_main "$R" cd2
git -C "${R:?}" merge -q --no-edit side
printf 'own-edit\n' >> "$R/a.txt"
assert_main_left_out "$R" "$TREE" "$HEAD1"
case_end

case_begin "code-delta-after-a-rebase" "bin/lib/review-code-codex/priority-collect.sh"
R="$(feature_repo rebase)"
TREE="$(git -C "${R:?}" rev-parse 'HEAD^{tree}')"
HEAD1="$(git -C "${R:?}" rev-parse HEAD)"
move_main "$R" rebase
git -C "${R:?}" rebase -q side
if git -C "${R:?}" merge-base --is-ancestor "$HEAD1" HEAD; then fail "precondition: the rebase rewrote the recorded head"; else pass "precondition: the rebase rewrote the recorded head"; fi
printf 'own-edit\n' >> "$R/a.txt"
assert_main_left_out "$R" "$TREE" "$HEAD1"
if pp_has_fixed "$(body)" "+alpha line 0"; then fail "the rebased, already reviewed lines are not sent again"; else pass "the rebased, already reviewed lines are not sent again"; fi
case_end

case_begin "code-delta-after-a-fast-forward" "bin/lib/review-code-codex/priority-collect.sh"
R="$(pp_new_repo ff)"
TREE="$(git -C "${R:?}" rev-parse 'HEAD^{tree}')"
HEAD1="$(git -C "${R:?}" rev-parse HEAD)"
move_main "$R" ff
git -C "${R:?}" merge -q --ff-only side
if [ "$(git -C "${R:?}" rev-parse HEAD)" = "$(git -C "${R:?}" rev-parse side)" ]; then pass "precondition: HEAD was fast-forwarded to main"; else fail "precondition: HEAD was fast-forwarded to main"; fi
printf 'own-edit\n' > "$R/a.txt"
git -C "${R:?}" add a.txt
assert_main_left_out "$R" "$TREE" "$HEAD1"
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

case_begin "unread-path-reappears-in-the-next-delta" "bin/lib/review-code-codex/priority-collect.sh"
R="$(feature_repo cd6)"
TREE="$(git -C "${R:?}" rev-parse 'HEAD^{tree}')"
HEAD1="$(git -C "${R:?}" rev-parse HEAD)"
printf 'read-edit-3337\n' >> "$R/a.txt"
printf 'unread-edit-3337\n' >> "$R/b.txt"
SHOWN_OID="$(git -C "${R:?}" hash-object a.txt)"
# The reviewer asks for a.txt only, and the author edits a.txt again before the review ends.
PP_ENV=(CXF_MCP="diff=a.txt edit=a.txt")
delta_run "$R" "$TREE" "$HEAD1"
PP_ENV=()
if [ "$(awk -F'\t' '$1 == "ADOPTED" { print $2, $3 }' "$SCOPE_OUT" 2>/dev/null)" = "a.txt $SHOWN_OID" ]; then pass "only a.txt is adopted, in the version the reviewer was shown"; else fail "only a.txt is adopted, in the version the reviewer was shown — got: $(cat "$SCOPE_OUT" 2>/dev/null)"; fi
if scope_has '^dropped' b.txt; then pass "scope-out lists the unread b.txt as dropped"; else fail "scope-out lists the unread b.txt as dropped"; fi
if record_scope_out "$R" f3337-cd6 "$TREE" "$HEAD1"; then pass "review-baseline record --from-sent accepts the scope-out"; else fail "review-baseline record --from-sent accepts the scope-out"; fi
TREE2="$(git -C "${R:?}" rev-parse -q --verify 'refs/agents-review/f3337-cd6/security-code^{tree}' 2>/dev/null)"
delta_run "$R" "${TREE2:-$TREE}" "$HEAD1"
B="$(body)"
if pp_has_fixed "$B" "+unread-edit-3337"; then pass "the unread b.txt is in the next delta"; else fail "the unread b.txt is in the next delta"; fi
if pp_has_fixed "$B" "+edited during the review"; then pass "the edit made during the review is in the next delta"; else fail "the edit made during the review is in the next delta"; fi
if pp_has_fixed "$B" "+read-edit-3337"; then fail "the a.txt edit that was read is not sent again"; else pass "the a.txt edit that was read is not sent again"; fi
case_end

case_begin "an-edit-between-the-kept-version-and-the-diff-is-sent-again" "bin/lib/review-code-codex/priority-collect.sh"
R="$(feature_repo cd7)"
TREE="$(git -C "${R:?}" rev-parse 'HEAD^{tree}')"
HEAD1="$(git -C "${R:?}" rev-parse HEAD)"
printf 'first-edit-3337\n' >> "$R/a.txt"
# The author edits a.txt once, right after whichever comes first: the hash that keeps its version, or its diff.
EDITOR_BIN="$TMPDIR_BASE/git-editor"
mkdir -p "$EDITOR_BIN"
cat > "$EDITOR_BIN/git" <<SH
#!/usr/bin/env bash
"$REAL_GIT" "\$@"
rc=\$?
case " \$* " in
    *" --name-only "*) ;;
    *" hash-object -w "*" a.txt "|*" diff "*" a.txt ")
        if [ ! -e "$EDITOR_BIN/done" ]; then : > "$EDITOR_BIN/done"; printf 'second-edit-3337\n' >> "$R/a.txt"; fi ;;
esac
exit "\$rc"
SH
chmod +x "$EDITOR_BIN/git"
PP_ENV=(PATH="$EDITOR_BIN:$MOCK_BIN:$PATH")
delta_run "$R" "$TREE" "$HEAD1"
PP_ENV=()
if pp_has_fixed "$(cat "$R/a.txt")" "second-edit-3337"; then pass "precondition: the edit happened while the diffs were made"; else fail "precondition: the edit happened while the diffs were made"; fi
if record_scope_out "$R" f3337-cd7 "$TREE" "$HEAD1"; then pass "review-baseline record --from-sent accepts the scope-out"; else fail "review-baseline record --from-sent accepts the scope-out"; fi
TREE2="$(git -C "${R:?}" rev-parse -q --verify 'refs/agents-review/f3337-cd7/security-code^{tree}' 2>/dev/null)"
delta_run "$R" "${TREE2:-$TREE}" "$HEAD1"
if pp_has_fixed "$(body)" "+second-edit-3337"; then pass "the edit is in the next delta"; else fail "the edit is in the next delta"; fi
if pp_has_fixed "$(body)" "+first-edit-3337"; then fail "the version that was kept is not sent again"; else pass "the version that was kept is not sent again"; fi
case_end

case_begin "a-commit-made-during-a-full-review-is-in-the-next-delta" "bin/lib/review-code-codex/priority-collect.sh"
R="$(pp_new_repo cd8)"
TREE="$(git -C "${R:?}" rev-parse 'HEAD^{tree}')"
printf 'uncommitted-3337\n' >> "$R/README.md"
cat > "$MOCK_BIN/codex" <<SH
#!/usr/bin/env bash
cat >> "$PP_CAPTURE"
printf 'late-commit-3337\n' > "$R/late.txt"
"$REAL_GIT" -C "$R" add late.txt
"$REAL_GIT" -C "$R" commit -q -m late late.txt
echo "(none)"
SH
rm -f "$SCOPE_OUT"
pp_exec "$R" --base main --scope-out "$SCOPE_OUT"
pp_install_capturing_mock
if [ "$(git -C "${R:?}" log -1 --format=%s)" = late ]; then pass "precondition: a commit was made during the review"; else fail "precondition: a commit was made during the review"; fi
if pp_has_fixed "$(body)" "late-commit-3337"; then fail "precondition: the review did not see it"; else pass "precondition: the review did not see it"; fi
BASE_TREE="$(awk -F'\t' '$1 == "BASE_TREE" { print $2 }' "$SCOPE_OUT")"
if [ "$BASE_TREE" = "$TREE" ]; then pass "the record starts from the commit the review started on"; else fail "the record starts from the commit the review started on — want $TREE, got ${BASE_TREE:-none}"; fi
if record_scope_out "$R" f3337-cd8 "$BASE_TREE" "$(git -C "${R:?}" rev-parse HEAD)"; then pass "review-baseline record --from-sent accepts the scope-out"; else fail "review-baseline record --from-sent accepts the scope-out"; fi
TREE2="$(git -C "${R:?}" rev-parse -q --verify 'refs/agents-review/f3337-cd8/security-code^{tree}' 2>/dev/null)"
delta_run "$R" "${TREE2:-$TREE}" "$(git -C "${R:?}" rev-parse HEAD)"
if pp_has_fixed "$(body)" "+late-commit-3337"; then pass "the commit is in the next delta"; else fail "the commit is in the next delta"; fi
if pp_has_fixed "$(body)" "+uncommitted-3337"; then fail "the edit that was reviewed is not sent again"; else pass "the edit that was reviewed is not sent again"; fi
case_end

case_begin "withheld-path-is-named-only" "bin/lib/review-code-codex/priority-collect.sh"
R="$(feature_repo cd4)"
TREE="$(git -C "${R:?}" rev-parse 'HEAD^{tree}')"
HEAD1="$(git -C "${R:?}" rev-parse HEAD)"
printf 'TOKEN=secret-value-2929\n' > "$R/.env"
git -C "${R:?}" add -f .env
printf 'visible-2929\n' >> "$R/a.txt"
delta_run "$R" "$TREE" "$HEAD1"
if pp_has_fixed "$(cat "$PP_CAPTURE" 2>/dev/null)$(body)" "secret-value-2929"; then fail "the .env content reaches neither the prompt nor the diff tool"; else pass "the .env content reaches neither the prompt nor the diff tool"; fi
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
