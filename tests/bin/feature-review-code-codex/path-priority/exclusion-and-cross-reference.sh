# Part of tests/bin/feature-review-code-codex/path-priority.sh (sourced, not standalone).
# Tests: bin/review-code-codex, bin/resolve-merge-base.sh, bin/run-codex-review-loop, skills/review-code-security/scripts/run-quality-gates.sh
# Tags: codex, review, exclusion, file-groups, cross-reference, path-encoding, scope:common, pwsh-not-required, TL2, working-tree, merge-base
# lang-check: ignore — P15 fixture uses a non-ASCII filename intentionally, to test that git's octal-escaping of such names doesn't drop them from the review.
# P10-P16 (#1976 / #1750 / #3337): WHICH paths are judged, not how many lines fit. P17-P19 (E24 redefinition, origin #1702): merge-base anchoring, path order, degraded-state untracked withholding with a committed diff.
# TL3 gap: real codex CLI arg/stdin handling and live model context limits are untested; P12 stubs resolve-merge-base.sh so `warn` is an asserted input; P15's non-ASCII path encoding is only exercised as this runner's own filesystem happens to encode it. Mitigation: WORKFLOW_USER_VERIFIED preflight, category merge-base-suspect.

# P10 — a path can be in the committed range AND still carry a staged edit on top. The review
#       target is the working tree vs merge-base (E24 redefinition), so the staged edit must be
#       in the body and no EXCLUDED line is printed. Small enough that nothing truncates.
PP_R10="$(pp_new_repo pp-p10)"
pp_gen "$PP_R10/mixed.txt" 10 "pp-p10-committed"
git -C "$PP_R10" add mixed.txt
git -C "$PP_R10" commit -q -m "committed change to mixed.txt"
echo "pp-p10-staged-on-top" >> "$PP_R10/mixed.txt"
git -C "$PP_R10" add mixed.txt

PP_ENV=(CODEX_REVIEW_MAX_DIFF_LINES=5000)
PP_OUT="$(pp_run "$PP_R10" --base main --no-log)"
PP_ENV=()
if [ ! -s "$PP_CAPTURE" ]; then
    fail "P10-no-caveat: no prompt was captured, so the absence of an exclusion caveat proves nothing"
elif grep -qF -e "were excluded from this review" -e "EXCLUDED SCOPE" "$PP_CAPTURE"; then
    fail "P10-no-caveat: the prompt still carries an exclusion SCOPE CAVEAT although nothing is excluded"
else
    pass "P10-no-caveat: the prompt carries no exclusion SCOPE CAVEAT"
fi
if pp_has "$PP_OUT" "^## Codex Review Scope: TRUNCATED"; then
    fail "P10: the fixture truncated, so a missing staged edit here could be the budget rather than the target. Output: $PP_OUT"
elif pp_has "$PP_OUT" "^## Codex Review Scope: EXCLUDED"; then
    fail "P10: an EXCLUDED line was printed although the working tree is the review target. Output: $PP_OUT"
elif pp_diff_body "$PP_CAPTURE" | grep -q "pp-p10-staged-on-top"; then
    pass "P10: the staged edit on top of a committed path is in the reviewed body, and no EXCLUDED line is printed"
else
    fail "P10: the staged edit on top of mixed.txt is missing from the reviewed body. Output: $PP_OUT"
fi

# ---------------------------------------------------------------------------
# P10b — the same dual membership, now asked as an arithmetic question. The changed-path set
#        is a UNION of three sources, and mixed.txt is a member of two of them. If the union
#        is built by concatenation rather than by deduplication, nothing visibly breaks: the
#        path is simply counted twice and its chunk is read twice. Presence alone cannot catch
#        this, so each count below is asserted separately.
# ---------------------------------------------------------------------------
PP_R10B="$(pp_new_repo pp-p10b)"
pp_gen "$PP_R10B/mixed.txt" 100 "pp-p10b-mixed"
pp_gen "$PP_R10B/other1.txt" 10 "pp-p10b-other1"
pp_gen "$PP_R10B/other2.txt" 10 "pp-p10b-other2"
pp_gen "$PP_R10B/zz-huge.txt" 6000 "pp-p10b-huge"
git -C "$PP_R10B" add mixed.txt other1.txt other2.txt zz-huge.txt
git -C "$PP_R10B" commit -q -m "four committed files"
# The second membership: mixed.txt is now in the committed set AND the staged set.
echo "pp-p10b-staged-on-top" >> "$PP_R10B/mixed.txt"
git -C "$PP_R10B" add mixed.txt

PP_ENV=(CODEX_REVIEW_MAX_DIFF_LINES=300)
PP_OUT="$(pp_run "$PP_R10B" --base main --no-log)"
PP_ENV=()

if printf '%s\n' "$PP_OUT" | grep -E "^## Codex Review Scope: TRUNCATED" | grep -q "3/4 changed files"; then
    pass "P10b-count: the dual-membership path is counted once — the headline reconciles as 3/4, not 3/5"
else
    fail "P10b-count: the changed-file total does not read 3/4, so the path in two sets was counted twice. Output: $PP_OUT"
fi

pp_10b_chunks=0
if [ -f "$PP_CAPTURE" ]; then
    pp_10b_chunks="$(pp_diff_body "$PP_CAPTURE" | grep -c "^diff --git a/mixed.txt" || true)"
fi
if [ "$pp_10b_chunks" = "1" ]; then
    pass "P10b-budget: and its chunk was handed over exactly once"
else
    fail "P10b-budget: mixed.txt's chunk appears $pp_10b_chunks time(s) in the reviewed body"
fi

pp_10b_staged="$(pp_diff_body "$PP_CAPTURE" | grep -c "pp-p10b-staged-on-top" || true)"
if pp_has "$PP_OUT" "^## Codex Review Scope: EXCLUDED"; then
    fail "P10b-no-excluded: an EXCLUDED line was printed although the working tree is the review target. Output: $PP_OUT"
elif [ "$pp_10b_staged" = "1" ]; then
    pass "P10b-no-excluded: no EXCLUDED line, and mixed.txt's staged-on-top content appears exactly once in the body"
else
    fail "P10b-no-excluded: mixed.txt's staged-on-top content appears $pp_10b_staged time(s) in the body (want exactly 1). Output: $PP_OUT"
fi

# P11 — an oversize file in the middle costs only itself (#3337): the file after it is still reviewed.
PP_R11="$(pp_new_repo pp-p11)"
pp_gen "$PP_R11/a-medium.txt" 100 "pp-p11-a-marker"
pp_gen "$PP_R11/b-large.txt" 300 "pp-p11-b-marker"
pp_gen "$PP_R11/c-small.txt" 5 "pp-p11-c-marker"

PP_ENV=(CODEX_REVIEW_MAX_DIFF_LINES=200)
# --base-state RESOLVED: the chunks are untracked, and UNKNOWN withholds untracked content (H1).
PP_OUT="$(pp_run "$PP_R11" --base main --base-state RESOLVED --no-log)"
PP_ENV=()
for pp_11 in a c; do
    if pp_diff_body "$PP_CAPTURE" | grep -q "pp-p11-$pp_11-marker"; then
        pass "P11[$pp_11]: a file that fits the budget is reviewed, whatever stands before it"
    else
        fail "P11[$pp_11]: a file that fits the budget was not handed to the reviewer. Output: $PP_OUT"
    fi
done
if pp_oversize_only "$PP_OUT" "b-large.txt" && [ "$(pp_scope_count "$PP_OUT" Dropped)" = "1" ]; then
    pass "P11: and the oversize file is the only one Dropped"
else
    fail "P11: b-large.txt is not the one file Dropped as oversize. Output: $PP_OUT"
fi

# P12 — run-quality-gates.sh prints `## merge-base: NOTE` when the baseline is warned about, and leaves the
#       codex review to `run-codex-review-loop --format security-code` (#2276).
PP_GATE_DIR="$TMPDIR_BASE/pp-gates-agents"
# run-codex-review-loop and run-quality-gates.sh resolve their ENTIRE toolchain — the reviewer,
# build-codex-context, the ledger CLI, the merge-base resolver, and every library each of them
# sources — from the script checkout they themselves live in. A curated subset always
# leaves one more dependency missing (the loop dies at a pre-flight `source` or a tool lookup
# before review-code-codex is ever reached, and P12 sees an empty report), so the fixture
# is a wholesale fake script checkout and both entrypoints are launched from inside it. The
# resolver stub written per-iteration below then overlays bin/resolve-merge-base.sh on top of
# this copy to drive the merge-base warn value.
mkdir -p "$PP_GATE_DIR/rules"
script_checkout_fixture_copy "$PP_GATE_DIR" bin hooks skills "${RCC_REVIEW_CRITERIA_PATHS[@]}"
# run-codex-review-loop pre-flight requires rules/core-principles.md in its script checkout as
# mandatory context (bin/run-codex-review-loop:39-40); build-codex-context reads it too.
cp "$AGENTS_ROOT/rules/core-principles.md" "$PP_GATE_DIR/rules/core-principles.md"
PP_GATES="$PP_GATE_DIR/skills/review-code-security/scripts/run-quality-gates.sh"
PP_SECLOOP="$PP_GATE_DIR/bin/run-codex-review-loop"
PP_SECLOOP_SEQ=""

pp_run_gates() { # <repo> ; prints the combined gate-runner output
    (cd "$1" && _timeout env PATH="$MOCK_BIN:$PATH" HOME="$TMPDIR_BASE" \
        bash "$PP_GATES" 2>/dev/null) || true
}

pp_run_secloop() { # <repo> <tag> ; prints the security-code loop's reviewer report
    # The caller runs this in $(...), so a counter bumped here never leaves the subshell: the
    # caller's per-run <tag> is what makes the session id and plans dir unique per run.
    PP_SECLOOP_SEQ="$2"
    local plans="$TMPDIR_BASE/pp-secloop-plans-$PP_SECLOOP_SEQ"
    local tradeoffs="$TMPDIR_BASE/pp-secloop-tradeoffs.md"
    mkdir -p "$plans"
    printf 'none\n' > "$tradeoffs"
    (cd "$1" && _timeout env PATH="$MOCK_BIN:$PATH" HOME="$TMPDIR_BASE" \
        bash "$PP_SECLOOP" --format security-code \
        --session-id "ppsec-$PP_SECLOOP_SEQ" --plans-dir "$plans" \
        --cap 2 \
        --accepted-tradeoffs "$tradeoffs" --repo-root "$1" 2>/dev/null) || true
}

for pp_warn in post-session-head none; do
    pp_write_resolver_stub "$PP_GATE_DIR" "$pp_warn"
    pp_gate_out="$(pp_run_gates "$PP_BIG")"
    pp_review_out="$(pp_run_secloop "$PP_BIG" "$pp_warn")"
    if pp_has "$pp_review_out" "^## Codex Review: PERFORMED"; then
        pass "P12[warn=$pp_warn]: the loop completes its codex review whatever the baseline warns"
    else
        fail "P12[warn=$pp_warn]: the codex review was not PERFORMED. Output: $pp_review_out"
    fi
    # The counterpart of the move: the gate must not be a second reviewer call site.
    if pp_has "$pp_gate_out" "^## Codex Review: "; then
        fail "P12[warn=$pp_warn]: run-quality-gates.sh still runs a codex review of its own, so the diff is reviewed twice. Output: $pp_gate_out"
        continue
    fi
    pp_note=no; pp_want=no
    [ "$pp_warn" = "none" ] || pp_want=yes
    pp_has "$pp_gate_out" "^## merge-base: NOTE" && pp_note=yes
    if [ "$pp_note" = "$pp_want" ]; then
        pass "P12[warn=$pp_warn]: the gate runner's NOTE follows the baseline's warning ($pp_note)"
    else
        fail "P12[warn=$pp_warn]: NOTE printed: $pp_note, wanted: $pp_want. Gate: $pp_gate_out"
    fi
done

# P14 — a cap of 0 or less must not make every file oversize: that is a review of nothing.
#       A 200-line file beside the 6000-line one tells "the 5000 default" from "no limit".
pp_gen "$PP_BIG/pp-p14-small.txt" 200 "pp-p14-small-marker"
git -C "${PP_BIG:?}" add pp-p14-small.txt
for pp_bad in 0 -1; do
    PP_ENV=(CODEX_REVIEW_MAX_DIFF_LINES="$pp_bad")
    PP_OUT="$(pp_run "$PP_BIG" --base main --no-log)"
    if pp_has "$PP_OUT" "^## Codex Review Scope: TRUNCATED" && [ "$(pp_scope_count "$PP_OUT" Dropped)" = "1" ] \
        && pp_diff_body "$PP_CAPTURE" | grep -q "pp-p14-small-marker"; then
        pass "P14[cap=$pp_bad]: a non-positive cap falls back to the 5000 default: only the 6000-line file is oversize"
    else
        fail "P14[cap=$pp_bad]: the default was not applied. Output: $PP_OUT"
    fi
done
git -C "${PP_BIG:?}" rm -q -f --cached pp-p14-small.txt
rm -f "$PP_BIG/pp-p14-small.txt"
PP_ENV=()

# ---------------------------------------------------------------------------
# P14a (C1, #1976 review gap) — the empty-collection edge: a clean repo with no committed
#      diff, no uncommitted changes and no untracked files at all. Every P-row above starts
#      from a fixture that has SOMETHING to review; none of them prove the opposite end of
#      the range — that when there is truly nothing to send, the script says so, says it
#      exactly once, spends nothing on codex, and never prints a scope/breakdown line that
#      would imply a review happened over an empty set.
# ---------------------------------------------------------------------------
PP_R14A="$(pp_new_repo pp-p14a)"

PP_ENV=()
pp_exec "$PP_R14A" --base main --base-state RECORDED --no-log  # trusted state: only then may SKIPPED claim "no untracked files"
if [ "$PP_RC" -eq 0 ]; then
    pass "P14a: a clean repo with no diff at all still exits 0"
else
    fail "P14a: a clean repo with no diff exited $PP_RC instead of 0"
fi
if [ "$PP_OUT_TEXT" = "## Codex Review: SKIPPED — empty diff (no committed changes vs main, no uncommitted changes, no untracked files)" ]; then
    pass "P14a: the output is exactly the empty-diff SKIPPED verdict, nothing else"
else
    fail "P14a: the output was not exactly the empty-diff SKIPPED verdict. Output: $PP_OUT_TEXT"
fi
if [ -f "$PP_CAPTURE" ]; then
    fail "P14a: codex was invoked (a prompt was captured) for a diff that has nothing to review"
else
    pass "P14a: codex was never invoked — no prompt was captured"
fi
if printf '%s\n' "$PP_OUT_TEXT" | grep -qE "^## Codex Review Scope:|^Reviewed \(|^Dropped \("; then
    fail "P14a: a scope/breakdown claim line appeared for a review that never ran. Output: $PP_OUT_TEXT"
else
    pass "P14a: no scope or breakdown claim line appears alongside the empty-diff skip"
fi

# ---------------------------------------------------------------------------
# P15 — paths are not words. A name with a space splits in two under any line-based read of
#       a name list, and a non-ASCII name comes back from git octal-escaped and quoted unless
#       core.quotePath is off — either one silently drops a real file out of the review.
#       The second run makes the file oversize, so that the report has to name it.
# ---------------------------------------------------------------------------
PP_R15="$(pp_new_repo pp-p15)"
PP_UNI='日本語 ファイル.txt'
pp_gen "$PP_R15/$PP_UNI" 20 "pp-p15-uni-marker"

if [ ! -f "$PP_R15/$PP_UNI" ]; then
    fail "P15: the fixture path with a space and non-ASCII characters could not be created on this filesystem"
else
    # --base-state RESOLVED: both files are untracked, and UNKNOWN withholds their content (H1).
    PP_OUT="$(pp_run "$PP_R15" --base main --base-state RESOLVED --no-log)"
    if pp_diff_body "$PP_CAPTURE" | grep -q "pp-p15-uni-marker"; then
        pass "P15: the diff of a path with a space and non-ASCII characters is handed to the reviewer"
    else
        fail "P15: the awkward path's diff is missing — it was mis-split or never classified. Output: $PP_OUT"
    fi
    PP_ENV=(CODEX_REVIEW_MAX_DIFF_LINES=10)
    PP_OUT="$(pp_run "$PP_R15" --base main --base-state RESOLVED --no-log)"
    PP_ENV=()
    if pp_dropped_for "$PP_OUT" "$PP_UNI" oversize; then
        pass "P15: and the Dropped line names it verbatim"
    else
        fail "P15: no Dropped line names the awkward path verbatim. Output: $PP_OUT"
    fi
    if printf '%s\n' "$PP_OUT" | grep -q '\\3[0-7][0-7]'; then
        fail "P15: the report carries octal-escaped path bytes — core.quotePath was left on. Output: $PP_OUT"
    else
        pass "P15: no octal-escaped path bytes reach the report"
    fi
fi

# ---------------------------------------------------------------------------
# P16 — the resolver behind P12 answers the same question twice with the same answer against an
#       unchanged tree. Both calls happen in this one process against one state.
# ---------------------------------------------------------------------------
PP_R16="$(pp_new_repo pp-p16)"
echo "an uncommitted edit" >> "$PP_R16/README.md"
PP_RESOLVER="$AGENTS_ROOT/bin/resolve-merge-base.sh"
PP_KV1="$( (cd "$PP_R16" && _timeout bash "$PP_RESOLVER" --format kv --no-fetch 2>/dev/null) || true )"
PP_KV2="$( (cd "$PP_R16" && _timeout bash "$PP_RESOLVER" --format kv --no-fetch 2>/dev/null) || true )"
if [ -z "$PP_KV1" ]; then
    fail "P16: the resolver produced no kv output at all, so idempotency cannot be asserted"
elif [ "$PP_KV1" = "$PP_KV2" ]; then
    pass "P16: two consecutive resolver calls against one unchanged tree return byte-identical kv output"
else
    fail "P16: the resolver answered differently on a second call against an unchanged tree. First: $PP_KV1 Second: $PP_KV2"
fi

# ---------------------------------------------------------------------------
# P17 — committed paths diff from merge-base(BASE, HEAD) to the working tree, never from BASE's
#       tip. BASE advances past the branch point with a new file AND a hunk in a file the branch
#       also edits; diffing from BASE's tip would surface both as reverse changes the session
#       never made. The branch's committed hunk and a staged edit on top of it must be present.
# ---------------------------------------------------------------------------
PP_R17="$(pp_new_base_repo pp-p17)"
pp_gen "$PP_R17/shared.txt" 30 "pp-p17-shared"
git -C "$PP_R17" add shared.txt
git -C "$PP_R17" commit -q -m "seed shared.txt at the branch point"
git -C "$PP_R17" checkout -q -b feature-pp-p17
echo "pp-p17-branch-hunk" >> "$PP_R17/shared.txt"
git -C "$PP_R17" commit -q -am "branch edits the tail of shared.txt"
git -C "$PP_R17" checkout -q main
{ echo "pp-p17-base-hunk"; tail -n +2 "$PP_R17/shared.txt"; } > "$PP_R17/shared.tmp"
mv "$PP_R17/shared.tmp" "$PP_R17/shared.txt"
pp_gen "$PP_R17/base-only.txt" 5 "pp-p17-base-only"
git -C "$PP_R17" add shared.txt base-only.txt
git -C "$PP_R17" commit -q -m "base advances: head hunk in shared.txt plus a base-only file"
git -C "$PP_R17" checkout -q feature-pp-p17
echo "pp-p17-staged-on-top" >> "$PP_R17/shared.txt"
git -C "$PP_R17" add shared.txt

PP_ENV=(CODEX_REVIEW_MAX_DIFF_LINES=5000)
PP_OUT="$(pp_run "$PP_R17" --base main --base-state RECORDED --no-log)"
PP_ENV=()
pp_17_body="$(pp_diff_body "$PP_CAPTURE")"
if [ -z "$pp_17_body" ]; then
    fail "P17: no reviewed body was captured, so merge-base anchoring cannot be asserted. Output: $PP_OUT"
else
    if pp_has "$pp_17_body" "pp-p17-base-hunk" || pp_has "$pp_17_body" "pp-p17-base-only"; then
        fail "P17-base-only: a change made only on BASE after the branch point reached the body — committed paths were diffed from BASE's tip, not merge-base"
    else
        pass "P17-base-only: neither the base-only file nor the base-only hunk in the shared file reaches the body"
    fi
    if pp_has "$pp_17_body" "^+pp-p17-branch-hunk"; then
        pass "P17-branch: the branch's own committed hunk is in the body"
    else
        fail "P17-branch: the branch's committed hunk is missing from the body. Output: $PP_OUT"
    fi
    if pp_has "$pp_17_body" "^+pp-p17-staged-on-top"; then
        pass "P17-staged: the staged edit on top of the committed path is in the body"
    else
        fail "P17-staged: the staged edit on top of shared.txt is missing from the body. Output: $PP_OUT"
    fi
fi

# P18 — path order (#3337): committed, uncommitted and untracked paths are handed over in one path
#       order, whatever kind they are; no kind is put in front of another.
PP_R18="$(pp_new_base_repo pp-p18)"
pp_gen "$PP_R18/c-unc.txt" 5 "pp-p18-unc-base"
git -C "$PP_R18" add c-unc.txt
git -C "$PP_R18" commit -q -m "seed the file the branch edits without committing"
git -C "$PP_R18" checkout -q -b feature-pp-p18
pp_gen "$PP_R18/a-rest.txt" 5 "pp-p18-rest"
pp_gen "$PP_R18/d-edited.txt" 5 "pp-p18-edited"
git -C "$PP_R18" add a-rest.txt d-edited.txt
git -C "$PP_R18" commit -q -m "two committed paths"
echo "pp-p18-edited-on-top" >> "$PP_R18/d-edited.txt"
echo "pp-p18-unc-edit" >> "$PP_R18/c-unc.txt"
pp_gen "$PP_R18/b-untracked.txt" 5 "pp-p18-untracked"

PP_ENV=(CODEX_REVIEW_MAX_DIFF_LINES=5000)
PP_OUT="$(pp_run "$PP_R18" --base main --base-state RECORDED --no-log)"
PP_ENV=()
pp_18_order=""
for pp_18_p in a-rest.txt b-untracked.txt c-unc.txt d-edited.txt; do
    pp_18_n="$(pp_diff_body "$PP_CAPTURE" | grep -n -m1 "^diff --git a/$pp_18_p " | cut -d: -f1 || true)"
    pp_18_order="$pp_18_order ${pp_18_n:-missing}"
done
pp_18_prev=0
pp_18_ok=1
for pp_18_n in $pp_18_order; do
    if [ "$pp_18_n" = "missing" ] || [ "$pp_18_n" -le "$pp_18_prev" ]; then pp_18_ok=0; break; fi
    pp_18_prev="$pp_18_n"
done
if [ "$pp_18_ok" = "1" ]; then
    pass "P18: the four kinds of path are handed over in path order (body lines:$pp_18_order)"
else
    fail "P18: the order is wrong or a file is missing — want a-rest, b-untracked, c-unc, d-edited; body lines:$pp_18_order. Output: $PP_OUT"
fi

# ---------------------------------------------------------------------------
# P19 — a non-empty committed diff does not lift degraded-state untracked withholding: under
#       SUSPECT/FALLBACK/UNRESOLVED the untracked file stays out of prompt and report, while the
#       committed change is still reviewed. RECORDED is the symmetric verdict: the same fixture
#       sends the untracked content, so the withholding is targeted, not blanket.
# ---------------------------------------------------------------------------
PP_R19="$(pp_new_repo pp-p19)"
pp_gen "$PP_R19/committed.txt" 5 "pp-p19-committed"
git -C "$PP_R19" add committed.txt
git -C "$PP_R19" commit -q -m "committed change"
echo "pp-p19-tracked-unstaged-append" >> "$PP_R19/committed.txt"
# Named plain-*, not secret-*: a credential-shaped name is withheld under every state (H2), which
# would make the RECORDED row below fail for a reason unrelated to the base state.
pp_gen "$PP_R19/plain-untracked.txt" 5 "pp-p19-untracked-secret"

PP_ENV=(CODEX_REVIEW_MAX_DIFF_LINES=5000)
PP_19_LOG_DIR="$TMPDIR_BASE/.claude/projects/codex-review"
for pp_state in SUSPECT FALLBACK UNRESOLVED; do
    # Logging stays on so the withheld marker can be looked for in stderr and the JSONL log too.
    rm -rf "$PP_19_LOG_DIR"
    pp_exec "$PP_R19" --base main --base-state "$pp_state"
    PP_OUT="$PP_OUT_TEXT"
    if [ ! -d "$PP_19_LOG_DIR" ] || [ -z "$(ls -A "$PP_19_LOG_DIR" 2>/dev/null)" ]; then
        fail "P19-channels[$pp_state]: no log file was written, so a clean JSONL log proves nothing"
    elif pp_has_fixed "$PP_ERR_TEXT" "pp-p19-untracked-secret" || grep -rqF "pp-p19-untracked-secret" "$PP_19_LOG_DIR" 2>/dev/null; then
        fail "P19-channels[$pp_state]: the withheld untracked content leaked into stderr or the JSONL log"
    else
        pass "P19-channels[$pp_state]: the withheld untracked content is in neither stderr nor the JSONL log"
    fi
    if pp_diff_body "$PP_CAPTURE" | grep -q "^+pp-p19-tracked-unstaged-append"; then
        pass "P19-tracked[$pp_state]: the tracked unstaged append is reviewed under a degraded base state — only untracked files are withheld"
    else
        fail "P19-tracked[$pp_state]: the tracked unstaged append to committed.txt is missing from the body under a degraded base state. Output: $PP_OUT"
    fi
    if [ -f "$PP_CAPTURE" ] && grep -q "pp-p19-untracked-secret" "$PP_CAPTURE"; then
        fail "P19[$pp_state]: untracked raw content was sent to the model under a degraded base state despite a committed diff"
    elif pp_has "$PP_OUT" "plain-untracked.txt"; then
        fail "P19[$pp_state]: the untracked path was named in the report while degraded. Output: $PP_OUT"
    elif ! pp_diff_body "$PP_CAPTURE" | grep -q "pp-p19-committed"; then
        fail "P19[$pp_state]: the committed change never reached the body, so the withholding proves nothing. Output: $PP_OUT"
    else
        pass "P19[$pp_state]: with a committed diff, the untracked file is still withheld from prompt and report while the committed change is reviewed"
    fi
done
PP_OUT="$(pp_run "$PP_R19" --base main --base-state RECORDED --no-log)"
if [ -f "$PP_CAPTURE" ] && grep -q "pp-p19-untracked-secret" "$PP_CAPTURE"; then
    pass "P19[RECORDED]: a trustworthy base state reviews the untracked file alongside the committed diff"
else
    fail "P19[RECORDED]: the untracked file was withheld although the base state is trustworthy. Output: $PP_OUT"
fi
PP_ENV=()
