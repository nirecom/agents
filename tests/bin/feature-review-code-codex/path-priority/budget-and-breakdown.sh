# Part of tests/bin/feature-review-code-codex-path-priority-exclusion.sh (sourced, not standalone).
# Tests: bin/review-code-codex
# Tags: codex, review, truncation, budget, breakdown, file-groups, scope:common, pwsh-not-required, TL2
# B checks the report against what was actually handed over: B1 the size of one review against several caps, B2 the
# TRUNCATED / Dropped lines path by path. A label alone would pass a script that says one thing and sends another.
# TL3 gap: real codex CLI's own context-window limit is untested (line count != tokens). Mitigation: WORKFLOW_USER_VERIFIED preflight, category merge-base-suspect.

# B1 — no single review is given more lines than the cap. Four files of 90 to 120 diff lines, several caps.
B_FOUR="$(pp_new_repo pp-b-four)"
for b_f in a b c d; do pp_gen "$B_FOUR/$b_f.txt" 100 "pp-b1-$b_f"; done
git -C "${B_FOUR:?}" add a.txt b.txt c.txt d.txt
git -C "${B_FOUR:?}" commit -q -m "four files of one size"

# b_largest_group — the most diff lines the manifest gave to one group; empty without a manifest.
b_largest_group() {
    node -e 'try { const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const by = {}; for (const f of m.files) if (f.group !== null) by[f.group] = (by[f.group] || 0) + f.lines;
console.log(Math.max(0, ...Object.values(by))); } catch (e) { /* no manifest: nothing */ }' "$PP_CAPTURE.seen.manifest"
}

for b_cap in 137 250 4999; do
    PP_ENV=(CODEX_REVIEW_MAX_DIFF_LINES="$b_cap")
    PP_OUT="$(pp_run "$B_FOUR" --base main --no-log)"
    PP_ENV=()
    b_n="$(b_largest_group)"
    b_all=1
    for b_f in a b c d; do pp_diff_body "$PP_CAPTURE" | grep -q "pp-b1-$b_f line 99" || b_all=0; done
    if [ -z "$b_n" ] || [ "$b_n" -eq 0 ]; then
        fail "B1[cap=$b_cap]: no group was given any diff. Output: $PP_OUT"
    elif [ "$b_n" -le "$b_cap" ] && [ "$b_all" = 1 ]; then
        pass "B1[cap=$b_cap]: the largest review holds $b_n lines, and all four files are read to their last line"
    else
        fail "B1[cap=$b_cap]: one review holds $b_n lines, or a file is missing (all read: $b_all). Output: $PP_OUT"
    fi
done

# B2 — four files, two of them over the cap on their own: the expected split is known in advance.
B_MIX="$(pp_new_repo pp-b-mix)"
pp_gen "$B_MIX/a-keep.txt" 10 "pp-b-a-marker"
pp_gen "$B_MIX/b-keep.txt" 10 "pp-b-b-marker"
pp_gen "$B_MIX/c-drop.txt" 500 "pp-b-c-marker"
pp_gen "$B_MIX/d-drop.txt" 500 "pp-b-d-marker"
git -C "${B_MIX:?}" add a-keep.txt b-keep.txt c-drop.txt d-drop.txt
git -C "${B_MIX:?}" commit -q -m "four files, two small two large"

PP_ENV=(CODEX_REVIEW_MAX_DIFF_LINES=200)
PP_OUT="$(pp_run "$B_MIX" --base main --no-log)"
PP_ENV=()

b_dc="$(pp_scope_count "$PP_OUT" Dropped)"
b_dp="$(pp_scope_paths "$PP_OUT" Dropped | sort | tr '\n' ' ')"
if [ "$b_dc" = "2" ]; then
    pass "B2-counts: the report declares 2 dropped files"
else
    fail "B2-counts: the report declares [$b_dc] dropped files, not 2. Output: $PP_OUT"
fi
if [ "$b_dp" = "c-drop.txt d-drop.txt " ] && pp_dropped_for "$PP_OUT" "c-drop.txt" oversize; then
    pass "B2-dropped: Dropped names exactly the two files over the cap, as oversize"
else
    fail "B2-dropped: Dropped lists [$b_dp], not 'c-drop.txt d-drop.txt' as oversize. Output: $PP_OUT"
fi

b_body_ok=1
for b_m in pp-b-a-marker pp-b-b-marker; do
    if ! pp_diff_body "$PP_CAPTURE" | grep -q "$b_m"; then
        b_body_ok=0
        fail "B2-content: $b_m belongs to a file that fits, but its diff never reached the reviewer"
    fi
done
for b_m in pp-b-c-marker pp-b-d-marker; do
    if [ -f "$PP_CAPTURE" ] && grep -q "$b_m" "$PP_CAPTURE"; then
        b_body_ok=0
        fail "B2-content: $b_m belongs to a Dropped file, yet its content was sent to the model"
    fi
done
if [ "$b_body_ok" = "1" ]; then
    pass "B2-content: every file not listed under Dropped was handed over, and every dropped one was not"
fi

if printf '%s\n' "$PP_OUT" | grep -E "^## Codex Review Scope: TRUNCATED" | grep -q "2/4 changed files"; then
    pass "B2-total: the TRUNCATED headline reconciles as 2/4, agreeing with the Dropped line"
else
    fail "B2-total: the TRUNCATED headline does not report 2/4 changed files. Output: $PP_OUT"
fi
