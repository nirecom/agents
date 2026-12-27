# Part of tests/bin/feature-review-code-codex-path-priority.sh (sourced, not standalone).
# Tests: bin/review-code-codex, bin/resolve-merge-base.sh
# Tags: codex, review, truncation, file-groups, path-ordering, budget, merge-base, scope:common, pwsh-not-required, TL2
# P (#1976 / #1750 / #3337): the budget is the size of ONE review, not the end of the diff. A file that fits is
# always read; only a file that alone exceeds the budget is left out, whole and by name.
# TL3 gap: real codex CLI arg/stdin handling and live model context limits are untested. Mitigation: WORKFLOW_USER_VERIFIED preflight, category merge-base-suspect.

# shellcheck source=./path-priority/helpers.sh
. "$AGENTS_ROOT/tests/bin/feature-review-code-codex/path-priority/helpers.sh"

pp_install_capturing_mock

# P1 — the session's own small file sits behind a file that alone exceeds the budget. No order of
#      the paths may cost it its review.
PP_R1="$(pp_new_repo pp-p1)"
pp_gen "$PP_R1/a-huge.txt" 6000 "pp-p1-huge-marker"
pp_gen "$PP_R1/z-staged.txt" 5 "pp-p1-staged-marker"
git -C "${PP_R1:?}" add a-huge.txt z-staged.txt
git -C "${PP_R1:?}" commit -q -m "both files committed"
echo "pp-p1-staged-on-top" >> "$PP_R1/z-staged.txt"
git -C "${PP_R1:?}" add z-staged.txt

PP_ENV=()
PP_OUT="$(pp_run "$PP_R1" --base main --no-log)"

if pp_diff_body "$PP_CAPTURE" | grep -q "pp-p1-staged-marker"; then
    pass "P1: the small file is reviewed although it sorts after a file that alone exceeds the budget"
else
    fail "P1: the small file's diff never reached the reviewer. Output: $PP_OUT"
fi
if pp_oversize_only "$PP_OUT" "a-huge.txt"; then
    pass "P1: and the over-budget file is Dropped as oversize, with none of it handed over"
else
    fail "P1: a-huge.txt is not reported as Dropped for oversize, or part of it was handed over. Output: $PP_OUT"
fi

# The same on the uncommitted path.
PP_R1F="$(pp_new_repo pp-p1f)"
pp_gen "$PP_R1F/a-small.txt" 5 "pp-p1f-small-marker"
pp_gen "$PP_R1F/z-huge.txt" 6000 "pp-p1f-huge-marker"
# RESOLVED: both files are untracked, and an omitted base state (UNKNOWN) withholds untracked content (H1).
PP_OUT="$(pp_run "$PP_R1F" --base main --base-state RESOLVED --no-log)"
if pp_diff_body "$PP_CAPTURE" | grep -q "pp-p1f-small-marker" && pp_oversize_only "$PP_OUT" "z-huge.txt"; then
    pass "P1-fallback: with no committed range, the small file is reviewed and the over-budget one is Dropped as oversize"
else
    fail "P1-fallback: the small file is absent, or the over-budget one is not Dropped whole. Output: $PP_OUT"
fi

# P2 — determinism of the report and of the diffs. The first run is captured before the second overwrites it.
PP_OUT_A="$(pp_run "$PP_R1" --base main --no-log)"
PP_BODY_A="$(pp_diff_body "$PP_CAPTURE")"
PP_OUT_B="$(pp_run "$PP_R1" --base main --no-log)"
PP_BODY_B="$(pp_diff_body "$PP_CAPTURE")"
PP_BD_A="$(printf '%s\n' "$PP_OUT_A" | grep -E "^(## Codex Review Scope: |Dropped \()" || true)"
PP_BD_B="$(printf '%s\n' "$PP_OUT_B" | grep -E "^(## Codex Review Scope: |Dropped \()" || true)"
if ! pp_has "$PP_BD_A" "^Dropped ("; then
    fail "P2: no Dropped line at all, so determinism cannot be asserted. Output: $PP_OUT_A"
elif [ "$PP_BD_A" = "$PP_BD_B" ]; then
    pass "P2: the scope report is byte-identical across two runs of one fixture"
else
    fail "P2: the scope report differs between two identical runs. A: $PP_BD_A B: $PP_BD_B"
fi
if [ -z "$PP_BODY_A" ]; then
    fail "P2-body: no diff was handed over in the first run, so its byte-identity cannot be asserted"
elif [ "$PP_BODY_A" = "$PP_BODY_B" ]; then
    pass "P2-body: the diffs handed to the reviewer are byte-identical across two runs"
else
    fail "P2-body: the diffs differ between two identical runs"
fi

# P3 — quiescence: a review that fits one group reports no scope at all.
PP_R3="$(pp_new_repo pp-p3)"
pp_gen "$PP_R3/small.txt" 20 "pp-p3-marker"
git -C "${PP_R3:?}" add small.txt
git -C "${PP_R3:?}" commit -q -m "small committed change"

PP_OUT="$(pp_run "$PP_R3" --base main --no-log)"
if printf '%s\n' "$PP_OUT" | grep -qE "^## Codex Review Scope: (GROUPED|TRUNCATED|EXCLUDED)|^(Reviewed|Dropped) \(|^Partially reviewed:"; then
    fail "P3: an in-budget review with nothing left out still printed a scope line. Output: $PP_OUT"
else
    pass "P3: an in-budget review with nothing left out prints no scope line"
fi
if pp_has "$PP_OUT" "^## Codex Review: PERFORMED"; then
    pass "P3-verdict: and the quiet run is quiet because it succeeded, not because it aborted"
else
    fail "P3-verdict: the quiet run produced no PERFORMED verdict, so P3's silence proves nothing. Output: $PP_OUT"
fi

# P4 — the only file exceeds the budget. No group has a file, codex still runs once, and the
#      report says that nothing was read.
PP_R4="$(pp_new_repo pp-p4)"
pp_gen "$PP_R4/only-huge.txt" 6000 "pp-p4-marker"
git -C "${PP_R4:?}" add only-huge.txt
git -C "${PP_R4:?}" commit -q -m "one oversized file"

PP_OUT="$(pp_run "$PP_R4" --base main --no-log)"
if [ "$(pp_calls)" = "1" ]; then
    pass "P4: a diff with no file left for a group still reaches the reviewer once"
else
    fail "P4: codex ran $(pp_calls) times, not once. Output: $PP_OUT"
fi
if pp_has "$PP_OUT" "^## Codex Review Scope: TRUNCATED.* 0/1 changed files.*INCOMPLETE"; then
    pass "P4: and the outcome is declared as 0 of 1 files, INCOMPLETE"
else
    fail "P4: no TRUNCATED line saying 0/1 changed files. Output: $PP_OUT"
fi
if pp_oversize_only "$PP_OUT" "only-huge.txt" && ! pp_has "$PP_OUT" "^Partially reviewed:"; then
    pass "P4: the file is Dropped as oversize: no part of it is shown as a partial review"
else
    fail "P4: the file was cut or not reported as oversize. Output: $PP_OUT"
fi

# P5 — the smallest budget: every file is oversize, and no line slips through.
PP_ENV=(CODEX_REVIEW_MAX_DIFF_LINES=1)
PP_OUT="$(pp_run "$PP_R3" --base main --no-log)"
PP_ENV=()
if pp_has "$PP_OUT" "^## Codex Review Scope: TRUNCATED" && pp_dropped_for "$PP_OUT" "small.txt" oversize; then
    pass "P5: a budget of 1 line announces TRUNCATED and drops the file as oversize"
else
    fail "P5: a budget of 1 line did not drop the file. Output: $PP_OUT"
fi
if [ -f "$PP_CAPTURE" ] && [ "$(pp_diff_body_lines "$PP_CAPTURE")" = "0" ]; then
    pass "P5: and not one line of diff was handed over"
else
    fail "P5: a budget of 1 handed over $(pp_diff_body_lines "$PP_CAPTURE") lines, or codex never ran. Output: $PP_OUT"
fi

# P6 — degraded-state suppression, tested where it can actually fail. The committed range is
#      EMPTY here, so the untracked file is a genuine review candidate under every state. Both
#      halves are asserted: a blanket suppression would satisfy the first one forever.
PP_R6="$(pp_new_repo pp-p6)"
echo "pp-p6-tracked-edit" >> "$PP_R6/README.md"
pp_gen "$PP_R6/plain-untracked.txt" 10 "pp-p6-untracked-marker"  # not secret-*: H2 withholds that name under every state

for pp_state in SUSPECT FALLBACK UNRESOLVED; do
    PP_OUT="$(pp_run "$PP_R6" --base main --base-state "$pp_state" --no-log)"
    if [ -f "$PP_CAPTURE" ] && grep -q "pp-p6-untracked-marker" "$PP_CAPTURE"; then
        fail "P6[$pp_state]: an untracked file's raw content was sent to the model under a degraded base state"
    elif pp_has "$PP_OUT" "plain-untracked.txt"; then
        fail "P6[$pp_state]: the untracked path was named in the scope report while degraded. Output: $PP_OUT"
    elif ! pp_has "$PP_OUT" "^## Codex Review: "; then
        fail "P6[$pp_state]: the run produced no verdict, so its silence about the untracked file proves nothing. Output: $PP_OUT"
    else
        pass "P6[$pp_state]: the untracked file stays out of the prompt, the diffs and the report, and the review still ran"
    fi
done

for pp_state in RECORDED RESOLVED; do
    PP_OUT="$(pp_run "$PP_R6" --base main --base-state "$pp_state" --no-log)"
    if [ -f "$PP_CAPTURE" ] && grep -q "pp-p6-untracked-marker" "$PP_CAPTURE"; then
        pass "P6[$pp_state]: a trustworthy base state still reviews the untracked file — suppression is targeted, not blanket"
    else
        fail "P6[$pp_state]: the untracked file was withheld although the base state is trustworthy. Output: $PP_OUT"
    fi
done

# P7 — the budget is a configuration value, and a malformed one does not become a cap of zero.
PP_R7="$(pp_new_repo pp-p7)"
pp_gen "$PP_R7/mid.txt" 200 "pp-p7-marker"
git -C "${PP_R7:?}" add mid.txt
git -C "${PP_R7:?}" commit -q -m "200-line file"

PP_ENV=(CODEX_REVIEW_MAX_DIFF_LINES=50)
PP_OUT="$(pp_run "$PP_R7" --base main --no-log)"
if pp_has "$PP_OUT" "^## Codex Review Scope: TRUNCATED" && pp_oversize_only "$PP_OUT" "mid.txt"; then
    pass "P7: CODEX_REVIEW_MAX_DIFF_LINES=50 makes a 200-line file oversize"
else
    fail "P7: the configured cap of 50 was not applied. Output: $PP_OUT"
fi

PP_ENV=(CODEX_REVIEW_MAX_DIFF_LINES=abc)
PP_OUT="$(pp_run "$PP_R7" --base main --no-log)"
PP_ENV=()
if pp_has "$PP_OUT" "^## Codex Review Scope: TRUNCATED"; then
    fail "P7-invalid: a non-numeric cap truncated a 200-line diff instead of falling back to the 5000 default. Output: $PP_OUT"
elif pp_has "$PP_OUT" "^## Codex Review: PERFORMED"; then
    pass "P7-invalid: a non-numeric cap falls back to the default and the review still runs"
else
    fail "P7-invalid: a non-numeric cap broke the run entirely. Output: $PP_OUT"
fi

# P8 — nothing is prioritised any more, so no warning of the baseline can make the order
#      untrusted, and a resolver that is absent costs nothing.
PP_STUB_DIR="$TMPDIR_BASE/pp-agents-stub"
pp_write_resolver_stub "$PP_STUB_DIR" "post-session-head"
script_checkout_fixture_copy "$PP_STUB_DIR" bin hooks "${RCC_REVIEW_CRITERIA_PATHS[@]}"
PP_SCRIPT="$PP_STUB_DIR/bin/review-code-codex"
PP_OUT="$(pp_run "$PP_R4" --base main --base-state RECORDED --no-log)"
if pp_has "$PP_OUT" "^## Codex Review Scope: PRIORITY-UNTRUSTED"; then
    fail "P8a: the review still talks about a priority order it does not have. Output: $PP_OUT"
elif pp_has "$PP_OUT" "^## Codex Review: PERFORMED" && pp_has "$PP_OUT" "^## Codex Review Scope: TRUNCATED"; then
    pass "P8a: a warned baseline plus an oversize file reports TRUNCATED only"
else
    fail "P8a: the run did not complete with an oversize file, so the missing line proves nothing. Output: $PP_OUT"
fi

rm -f "$PP_STUB_DIR/bin/resolve-merge-base.sh"
PP_OUT="$(pp_run "$PP_R4" --base main --base-state RECORDED --no-log)"
if pp_has "$PP_OUT" "^## Codex Review: PERFORMED"; then
    pass "P8c: a missing resolver is survived — the review completes"
else
    fail "P8c: the resolver being absent cost the review itself. Output: $PP_OUT"
fi
PP_SCRIPT=""
