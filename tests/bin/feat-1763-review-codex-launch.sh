#!/usr/bin/env bash
# tests/bin/feat-1763-review-codex-launch.sh
# Tests: bin/github-issues/review-survey-verdict-codex.sh
# Tags: issue-create, verdict, review, codex, web-search, toggle-removal, prompt-contract, scope:issue-specific, pwsh-not-required, TL2, input-size-guard, exit-127, verdict-disputed, issue-2225, severity, proposal-sha256, issue-2019, issue-3145, fix-in-session, issue-2020, issue-3109, usage-limit
# TL3 gap: real `codex exec` + `-c tools.web_search=true` reaching the network (codex is a
#   recording mock); whether real search queries obey the leak-prevention instruction.
# Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via
#   bin/check-verification-gate.sh category: skill-orchestration.
# W1/W2 web search opt-in (default off; when on, no repo identifiers in queries); W3/W4
#   removed ISSUE_VERDICT_REVIEW switch + CODEX_TIMEOUT_SECS; G1-G3 #2475 codex guard.
# lang-check: ignore -- grep patterns match Japanese wording in the prompt under test.

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
RS="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/review-survey-verdict-codex.sh"
RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

PASS=0; FAIL=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }; fail() { echo "FAIL: $1 — $2"; FAIL=$((FAIL + 1)); }
red()  { fail "$1" "RED-EXPECTED: bin/github-issues/review-survey-verdict-codex.sh not found"; }

RS_PRESENT=no; [ -f "$RS" ] && RS_PRESENT=yes

WORK="$(mktemp -d)"; readonly WORK
trap 'rm -rf "$WORK"' EXIT
harness_isolate "$WORK/iso"
MOCKDIR="$WORK/bin"; mkdir -p "$MOCKDIR"

# codex mock: records argv (one arg per line) and the prompt it received on stdin.
cat > "$MOCKDIR/codex" <<'MOCK'
#!/usr/bin/env bash
printf '%s\n' "$@" > "${CODEX_ARGV_LOG:-/dev/null}"
cat > "${CODEX_PROMPT_LOG:-/dev/null}"
if [ -n "${CODEX_MOCK_OUT:-}" ] && [ -f "$CODEX_MOCK_OUT" ]; then cat "$CODEX_MOCK_OUT"; fi
exit "${CODEX_MOCK_RC:-0}"
MOCK
chmod +x "$MOCKDIR/codex"

ART="$WORK/survey.json"
cat > "$ART" <<'JSON'
{ "schema_version": 3,
  "proposal": { "title": "Reviewer must not leak the repo name", "background": "BG", "changes": "CH" },
  "verdict": "none", "same_fix": false, "target": null, "children": [], "related": [],
  "reason": "survey reason",
  "relations_mode": "batched", "relation_errors": [],
  "candidates": [
    { "number": 10, "title": "c10", "state": "open", "labels": [], "body": "b10",
      "relation_status": "resolved", "parent_number": null, "parent_is_meta": false, "has_sub_issues": false },
    { "number": 11, "title": "c11", "state": "closed", "labels": [], "body": "b11",
      "relation_status": "resolved", "parent_number": null, "parent_is_meta": false, "has_sub_issues": false }
  ] }
JSON

REVIEW_OK='{"verdict":"none","target":null,"children":[],"related":[],"reason":"nothing matches","worth_filing":true,"same_fix":false}'

# run_review <case> [env assignments...] → RC / OUT / LAST / ARGV / PROMPT; LOG_ARGS are its logging options.
LOG_ARGS=(--no-log)
run_review() {
    local name="$1"; shift
    CASE_DIR="$WORK/$name"; mkdir -p "$CASE_DIR"
    printf '%s' "${REVIEW_OUT:-$REVIEW_OK}" > "$CASE_DIR/codex-out.txt"
    ARGV="$CASE_DIR/argv.txt"; PROMPT="$CASE_DIR/prompt.txt"; FINAL="$CASE_DIR/final.json"
    [ "$RS_PRESENT" = "yes" ] || { RC=127; OUT=''; LAST=''; return 0; }
    OUT=$(env "$@" \
            CODEX_MOCK_OUT="$CASE_DIR/codex-out.txt" \
            CODEX_ARGV_LOG="$ARGV" CODEX_PROMPT_LOG="$PROMPT" \
            PATH="$MOCKDIR:$PATH" \
            "$RWT" 40 bash "$RS" --artifact "$ART" --out "$FINAL" "${LOG_ARGS[@]}" 2>"$CASE_DIR/stderr.txt")
    RC=$?
    LAST=$(printf '%s\n' "$OUT" | grep -E '^review_result:' | tail -n 1)
}

echo "=== W1: web search is OFF by default — no flag, and the prompt never offers it ==="
# ISSUE_VERDICT_WEB_SEARCH is passed empty so an operator's exported value cannot decide
# this case: emptiness sends the script down its configured-default path, which ships off.
# The launch flag and the prompt text are one decision, so they are asserted together.
run_review w1 ISSUE_VERDICT_WEB_SEARCH=
if [ "$RS_PRESENT" != "yes" ]; then
    red "W1-argv-has-no-web-search-config"; red "W1-argv-still-exec-skip-git"
    red "W1-review-performed"; red "W1-prompt-omits-search-offer"
else
    if [ -s "$ARGV" ] && ! grep -qxF -- 'tools.web_search=true' "$ARGV"; then
        pass "W1-argv-has-no-web-search-config"
    else
        fail "W1-argv-has-no-web-search-config" "codex argv must NOT carry 'tools.web_search=true' by default (got: $(tr '\n' ' ' < "$ARGV" 2>/dev/null))"
    fi
    # The toggle must gate ONLY the flag, not the existing launch shape.
    if grep -qxF -- 'exec' "$ARGV" && grep -qxF -- '--skip-git-repo-check' "$ARGV"; then
        pass "W1-argv-still-exec-skip-git"
    else
        fail "W1-argv-still-exec-skip-git" "the existing 'exec --skip-git-repo-check' launch shape regressed (got: $(tr '\n' ' ' < "$ARGV" 2>/dev/null))"
    fi
    [ "$LAST" = "review_result: upheld" ] && pass "W1-review-performed" \
        || fail "W1-review-performed" "want 'review_result: upheld' (got: '${LAST:-<none>}')"
    # Offering a tool the launch did not grant would spend the reviewer's attention on a
    # capability it does not have, and invites a worth_filing:false justified by a search
    # it never ran.
    # Plain -i regex, not -iF: some grep builds (Git Bash) abort on the -i + -F pair,
    # and an aborting grep would satisfy this negative assertion for the wrong reason.
    if [ -s "$PROMPT" ] && ! grep -qi 'You MAY use web search' "$PROMPT"; then
        pass "W1-prompt-omits-search-offer"
    else
        fail "W1-prompt-omits-search-offer" "with search off the prompt must not tell the reviewer it may search"
    fi
fi

echo ""
echo "=== W2: opt-in ON adds the flag AND forbids repo identifiers in queries ==="
# With search on, whatever the reviewer types into a query leaves the machine. The
# candidate bodies and the proposal come from a repository that may be private, so the
# prompt has to state the constraint explicitly — the model has no other way to know
# which parts of its context are outbound-unsafe.
run_review w2 ISSUE_VERDICT_WEB_SEARCH=on
if [ "$RS_PRESENT" != "yes" ] || [ ! -s "${PROMPT:-/nonexistent}" ]; then
    red "W2-argv-has-web-search-config"; red "W2-prompt-mentions-search"
    red "W2-prompt-prohibits-identifiers"; red "W2-prompt-names-what-to-omit"
else
    if grep -qxF -- '-c' "$ARGV" && grep -qxF -- 'tools.web_search=true' "$ARGV"; then
        pass "W2-argv-has-web-search-config"
    else
        fail "W2-argv-has-web-search-config" "ISSUE_VERDICT_WEB_SEARCH=on must add '-c tools.web_search=true' (got: $(tr '\n' ' ' < "$ARGV" 2>/dev/null))"
    fi
    grep -qiE 'web[ _-]?search|search quer' "$PROMPT" \
        && pass "W2-prompt-mentions-search" \
        || fail "W2-prompt-mentions-search" "the prompt never tells the reviewer that search is available"
    grep -qiE 'do not|never|must not|禁止' "$PROMPT" \
        && pass "W2-prompt-prohibits-identifiers" \
        || fail "W2-prompt-prohibits-identifiers" "the prompt carries no prohibition wording around search"
    # The three identifiers that would make a query traceable back to the repository.
    MISSING=''
    grep -qiE 'repositor|repo name' "$PROMPT" || MISSING="$MISSING repo-name"
    grep -qiE 'url' "$PROMPT"                 || MISSING="$MISSING url"
    grep -qiE 'issue number|#[0-9]'  "$PROMPT" || MISSING="$MISSING issue-number"
    if [ -z "$MISSING" ]; then
        pass "W2-prompt-names-what-to-omit"
    else
        fail "W2-prompt-names-what-to-omit" "the prompt must name each identifier to keep out of queries; missing:$MISSING"
    fi
fi

echo ""
echo "=== W3: the deleted ISSUE_VERDICT_REVIEW switch no longer disables anything ==="
# The switch is removed in this PR. If any read of it survives, the review silently
# becomes optional again — and an env var left over in a developer's .env would turn
# the gate's most informative input off without a single visible symptom.
run_review w3 ISSUE_VERDICT_REVIEW=off
if [ "$RS_PRESENT" != "yes" ]; then
    red "W3-off-does-not-skip"; red "W3-off-still-invokes-codex"
else
    [ "$LAST" = "review_result: upheld" ] && pass "W3-off-does-not-skip" \
        || fail "W3-off-does-not-skip" "ISSUE_VERDICT_REVIEW=off must have no effect; want 'review_result: upheld' (got: '${LAST:-<none>}')"
    [ -s "$PROMPT" ] && pass "W3-off-still-invokes-codex" \
        || fail "W3-off-still-invokes-codex" "codex was never invoked — a removed switch still gates the review"
fi

echo ""
echo "=== W4: the review timeout is read from CODEX_TIMEOUT_SECS ==="
# A wrapper still reading the retired ISSUE_VERDICT_REVIEW_TIMEOUT_SECS would silently use the default.
if [ "$RS_PRESENT" != "yes" ]; then
    red "W4-new-timeout-name-honoured"; red "W4-old-timeout-name-gone"
else
    cat > "$MOCKDIR/codex" <<'SLOW'
#!/usr/bin/env bash
printf '%s\n' "$@" > "${CODEX_ARGV_LOG:-/dev/null}"
cat > "${CODEX_PROMPT_LOG:-/dev/null}"
sleep 10
SLOW
    chmod +x "$MOCKDIR/codex"

    # Elapsed time discriminates: an ignored CODEX_TIMEOUT_SECS also ends in "invalid" once the mock finishes.
    T0=$(date +%s)
    run_review w4 CODEX_TIMEOUT_SECS=2
    ELAPSED=$(( $(date +%s) - T0 ))
    if [ "$LAST" = "review_result: invalid" ] && [ "$ELAPSED" -lt 8 ]; then
        pass "W4-new-timeout-name-honoured (elapsed=${ELAPSED}s)"
    else
        fail "W4-new-timeout-name-honoured" "CODEX_TIMEOUT_SECS=2 must cut the 10s reviewer short and fold to invalid (got: '${LAST:-<none>}', elapsed=${ELAPSED}s)"
    fi

    if grep -qF 'ISSUE_VERDICT_REVIEW_TIMEOUT_SECS' "$RS"; then
        fail "W4-old-timeout-name-gone" "the retired ISSUE_VERDICT_REVIEW_TIMEOUT_SECS name is still read by the script"
    else
        pass "W4-old-timeout-name-gone"
    fi
fi

echo ""
echo "=== G1-G3 (#2475): the shared codex input-size guard and exit-127 diagnosis ==="
# Every codex launch path must refuse an over-limit prompt BEFORE spawning codex and must
# name the cause of an exit 127 instead of a bare code; both still fold to `invalid`.
# W4 left a slow mock in place; restore the recording mock (argv file = "codex was run").
cat > "$MOCKDIR/codex" <<'MOCK'
#!/usr/bin/env bash
printf '%s\n' "$@" > "${CODEX_ARGV_LOG:-/dev/null}"
cat > "${CODEX_PROMPT_LOG:-/dev/null}"
if [ -n "${CODEX_MOCK_OUT:-}" ] && [ -f "$CODEX_MOCK_OUT" ]; then cat "$CODEX_MOCK_OUT"; fi
exit "${CODEX_MOCK_RC:-0}"
MOCK
chmod +x "$MOCKDIR/codex"

node_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
# review_field <final.json> <review-key> — one field of the final artifact's review{}.
review_field() {
    node -e 'try { const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).review || {};
      process.stdout.write(String(r[process.argv[2]])); } catch (e) { process.stdout.write("UNREADABLE"); }' \
      "$(node_path "$1")" "$2" 2>/dev/null
}

if [ "$RS_PRESENT" != "yes" ]; then
    red "G1-oversized-codex-not-launched"; red "G1-oversized-folds-invalid"; red "G1-detail-names-input-too-large"
    red "G2-exit127-detail-diagnosed"; red "G3-sources-cli-exec-guard"
else
    # G1: proposal.background reaches the prompt unsliced, so 1.1M chars there puts the
    # prompt over the 1048576-char codex input limit.
    ART_SMALL="$ART"; ART="$WORK/survey-big.json"
    node -e 'const fs = require("fs"); const a = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      a.proposal.background = "x".repeat(1100000); fs.writeFileSync(process.argv[2], JSON.stringify(a));' \
      "$(node_path "$ART_SMALL")" "$(node_path "$ART")"
    run_review g1
    ART="$ART_SMALL"
    [ ! -e "$ARGV" ] && pass "G1-oversized-codex-not-launched" \
        || fail "G1-oversized-codex-not-launched" "codex was spawned with an over-limit prompt (argv: $(tr '\n' ' ' < "$ARGV" 2>/dev/null))"
    G1_STATUS="$(review_field "$FINAL" status)"
    [ "$LAST" = "review_result: invalid" ] && [ "$G1_STATUS" = "invalid" ] \
        && pass "G1-oversized-folds-invalid" \
        || fail "G1-oversized-folds-invalid" "want review_result invalid + review.status invalid (got: '${LAST:-<none>}', status=$G1_STATUS)"
    G1_DETAIL="$(review_field "$FINAL" detail)"
    case "$G1_DETAIL" in
        *"input too large"*) pass "G1-detail-names-input-too-large" ;;
        *) fail "G1-detail-names-input-too-large" "review.detail must carry the guard message (got: '$G1_DETAIL')" ;;
    esac

    # G2: "codex exited 127" says nothing about why; the guard's diagnosis line does.
    run_review g2 CODEX_MOCK_RC=127
    G2_DETAIL="$(review_field "$FINAL" detail)"
    case "$G2_DETAIL" in
        *"exit 127:"*) pass "G2-exit127-detail-diagnosed" ;;
        *) fail "G2-exit127-detail-diagnosed" "review.detail must carry the cli_exec_guard_diagnose_127 line (got: '$G2_DETAIL')" ;;
    esac

    # G3: static pin — removing the guard wiring must fail a test, not degrade quietly.
    if grep -qF 'cli-exec-guard.sh' "$RS" && grep -qF 'cli_exec_guard_input_size' "$RS" \
        && grep -qF 'cli_exec_guard_diagnose_127' "$RS"; then
        pass "G3-sources-cli-exec-guard"
    else
        fail "G3-sources-cli-exec-guard" "the script must source bin/lib/cli-exec-guard.sh and call both guard functions"
    fi
fi

echo ""
echo "=== D1-D4 (#2225): a disagreeing reviewer is recorded as disputed, never applied ==="
top_field() { node -e 'try { const a = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  process.stdout.write(String(a[process.argv[2]])); } catch (e) { process.stdout.write("UNREADABLE"); }' "$(node_path "$1")" "$2" 2>/dev/null; }
# dispute_case <name> <reviewer-json> — survey says none; the reviewer says otherwise.
dispute_case() { REVIEW_OUT="$2" run_review "$1"
    local got="$LAST|$(review_field "$FINAL" status)|$(top_field "$FINAL" verdict)|$(top_field "$FINAL" target)"
    [ "$got" = "review_result: disputed|disputed|none|null" ] && pass "$1-disputed-survey-kept" \
        || fail "$1-disputed-survey-kept" "want last|status|verdict|target = review_result: disputed|disputed|none|null (got: $got)"; }
# survey_vs_review <name> <survey fields> <reviewer fields> <status> — both verdicts keep their own fields; #12 is an added candidate.
survey_vs_review() { local plain="$ART" got; ART="$WORK/$1.json"
    node -e 'const fs = require("fs"), a = { ...JSON.parse(fs.readFileSync(process.argv[1], "utf8")), ...JSON.parse(process.argv[3]) }; a.candidates.push({ ...a.candidates[0], number: 12 }); fs.writeFileSync(process.argv[2], JSON.stringify(a));' "$(node_path "$plain")" "$(node_path "$ART")" "$2"
    REVIEW_OUT="${3%\}},\"reason\":\"r\",\"worth_filing\":true,\"same_fix\":false}" run_review "$1"; ART="$plain"
    got="$(node -e 'const p = (o) => JSON.stringify({ verdict: o.verdict, target: o.target, children: o.children, related: o.related }); try { const a = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.stdout.write([a.review.status, p(a), p(a.review)].join("|")); } catch (e) { process.stdout.write("UNREADABLE"); }' "$(node_path "$FINAL")")"
    [ "$LAST|$got" = "review_result: $4|$4|$2|$3" ] && pass "$1" || fail "$1" "want status $4 and each side's own fields (got: $LAST|$got)"; }
if [ "$RS_PRESENT" != "yes" ]; then
    red "D1-disputed-survey-kept"; red "D2-related-only-difference-upheld"; red "D2-target-difference-disputed"; red "D2-children-difference-disputed"; red "D3-upheld-unchanged"; red "D4-no-review-nulls"; red "S1-severity-and-sha-recorded"; red "S2-out-of-vocabulary-severity-absent"
    red "S3-MEDIUM-severity-recorded"; red "S3-LOW-severity-recorded"; red "S3-NOT-DEFECT-severity-recorded"; red "S4-prompt-requests-independent-severity"
else
    dispute_case D1 '{"verdict":"make-parent","target":null,"children":[10,11],"related":[],"reason":"umbrella","worth_filing":true,"same_fix":false}'
    got="$(review_field "$FINAL" verdict)|$(review_field "$FINAL" children)|$(review_field "$FINAL" related)|$(top_field "$FINAL" children)"
    [ "$got" = "make-parent|10,11||" ] && pass "D1-review-carries-make-parent-children" \
        || fail "D1-review-carries-make-parent-children" "want review verdict|children|related|top children = make-parent|10,11|| (got: $got)"
    survey_vs_review D2-related-only-difference-upheld '{"verdict":"sibling","target":null,"children":[],"related":[10]}' '{"verdict":"sibling","target":null,"children":[],"related":[11]}' upheld
    survey_vs_review D2-target-difference-disputed '{"verdict":"sub-of","target":10,"children":[],"related":[]}' '{"verdict":"sub-of","target":11,"children":[],"related":[]}' disputed
    survey_vs_review D2-children-difference-disputed '{"verdict":"make-parent","target":null,"children":[10,11],"related":[]}' '{"verdict":"make-parent","target":null,"children":[10,12],"related":[]}' disputed
    run_review D3
    got="$LAST|$(review_field "$FINAL" status)|$(top_field "$FINAL" verdict)|$(review_field "$FINAL" children)|$(review_field "$FINAL" related)"
    [ "$got" = "review_result: upheld|upheld|none||" ] && pass "D3-upheld-unchanged" \
        || fail "D3-upheld-unchanged" "want review_result: upheld|upheld|none|| (got: $got)"
    run_review D4 CODEX_MOCK_RC=1
    got="$(review_field "$FINAL" children)|$(review_field "$FINAL" related)"
    [ "$got" = "null|null" ] && pass "D4-no-review-nulls" \
        || fail "D4-no-review-nulls" "a failed review leaves review.children/related null (got: $got, status=$(review_field "$FINAL" status))"
    # S1/S2 (#2019 S4-3): the reviewer's HIGH|MEDIUM|LOW|NOT-DEFECT lands in review.severity, and
    # review.proposal_sha256 is the sha256 of the artifact bytes judged (a later claim edit no longer
    # matches, so G0 stops treating it as HIGH). An out-of-vocabulary value keeps the status, drops the field.
    REVIEW_OUT="${REVIEW_OK%?},\"severity\":\"HIGH\"}" run_review S1; SHA="$(node -e 'process.stdout.write(require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[1])).digest("hex"))' "$(node_path "$ART")")"; got="$LAST|$(review_field "$FINAL" severity)|$(review_field "$FINAL" proposal_sha256)"; [ "$got" = "review_result: upheld|HIGH|$SHA" ] && pass "S1-severity-and-sha-recorded" || fail "S1-severity-and-sha-recorded" "want review_result: upheld|HIGH|<artifact sha256> (got: $got)"
    REVIEW_OUT="${REVIEW_OK%?},\"severity\":\"SEVERE\"}" run_review S2; got="$LAST|$(review_field "$FINAL" severity)"; [ "$got" = "review_result: upheld|undefined" ] && pass "S2-out-of-vocabulary-severity-absent" || fail "S2-out-of-vocabulary-severity-absent" "want review_result: upheld with review.severity absent (got: $got)"
    # S3: every non-HIGH level of the vocabulary lands in review.severity as the reviewer wrote it.
    for S3_SEV in MEDIUM LOW NOT-DEFECT; do
        REVIEW_OUT="${REVIEW_OK%?},\"severity\":\"$S3_SEV\"}" run_review "S3-$S3_SEV"
        got="$LAST|$(review_field "$FINAL" severity)"
        [ "$got" = "review_result: upheld|$S3_SEV" ] && pass "S3-$S3_SEV-severity-recorded" \
            || fail "S3-$S3_SEV-severity-recorded" "want review_result: upheld|$S3_SEV (got: $got)"
    done
    # S4: the review prompt itself asks for an independent severity judgement and its output shape.
    if [ -s "$PROMPT" ] && grep -qF "judge the proposal's severity yourself" "$PROMPT" && grep -qF '"severity":"HIGH|MEDIUM|LOW|not-a-defect"' "$PROMPT"; then
        pass "S4-prompt-requests-independent-severity"
    else
        fail "S4-prompt-requests-independent-severity" "the review prompt must ask the reviewer to judge severity and show the severity field in the output shape"
    fi
fi

echo ""
echo "=== F1 (#3145): closes_session reaches the codex prompt and the final candidate projection ==="
# fix-in-session is legal only on a target whose closes_session is yes, so the reviewer must SEE the
# flag per candidate, the prompt must offer the verdict, and write_final must carry the flag forward
# (a dropped flag downstream reads as "not this session's issue").
if [ "$RS_PRESENT" != "yes" ]; then
    red "F1-prompt-offers-fix-in-session"; red "F1-prompt-candidate-closes-session"; red "F1-final-projection-closes-session"
else
    ART_PLAIN="$ART"; ART="$WORK/survey-fis.json"
    node -e 'const fs = require("fs"); const a = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      a.candidates[0].closes_session = true; fs.writeFileSync(process.argv[2], JSON.stringify(a));' \
      "$(node_path "$ART_PLAIN")" "$(node_path "$ART")"
    REVIEW_OUT='{"verdict":"fix-in-session","target":10,"children":[],"related":[],"reason":"this session closes #10","worth_filing":true,"same_fix":true}' run_review F1
    ART="$ART_PLAIN"
    grep -qF 'Allowed verdicts: none | reopen | sub-of | make-parent | sibling | fix-in-session' "$PROMPT" \
        && grep -qF 'fix-in-session is allowed only with a target whose closes_session is yes' "$PROMPT" \
        && pass "F1-prompt-offers-fix-in-session" \
        || fail "F1-prompt-offers-fix-in-session" "the prompt must list fix-in-session and restrict it to a closes_session target"
    got="$(awk '/^#10 /{c=10} /^#11 /{c=11} /^  closes_session: /{print c "=" $2}' "$PROMPT" | tr '\n' ' ')"
    [ "$got" = "10=yes 11=no " ] && pass "F1-prompt-candidate-closes-session" \
        || fail "F1-prompt-candidate-closes-session" "each candidate row must carry closes_session yes/no (got: '$got')"
    got="$LAST|$(node -e 'try { const a = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      process.stdout.write(a.candidates.map((c) => c.number + "=" + c.closes_session).join(",")); } catch (e) { process.stdout.write("UNREADABLE"); }' "$(node_path "$FINAL")" 2>/dev/null)|$(review_field "$FINAL" verdict)"
    [ "$got" = "review_result: disputed|10=true,11=false|fix-in-session" ] && pass "F1-final-projection-closes-session" \
        || fail "F1-final-projection-closes-session" "want review_result: disputed|10=true,11=false|fix-in-session (got: $got)"
fi

echo ""
echo "=== A1-A3 (#2020): the Reporting minimum section reaches the prompt as adoption conditions ==="
# The reviewer judges worth_filing against the same reporting bar the code review uses, so the prompt
# carries that section between the ADOPTION CONDITIONS markers. A criteria file without the section
# must stop the review before codex runs: a review with no bar would uphold anything.
# adoption_block — the prompt lines between the two markers.
adoption_block() { awk '/^\[ADOPTION CONDITIONS END\]$/{f=0} f{print} /^\[ADOPTION CONDITIONS START\]$/{f=1}' "$PROMPT" 2>/dev/null; }
if [ "$RS_PRESENT" != "yes" ]; then
    red "A1-prompt-carries-reporting-minimum"; red "A2-fixture-section-delivered"; red "A3-missing-section-fails-before-codex"; red "A4-empty-section-fails-before-codex"
else
    run_review A1
    WANT_SECT="$( . "$SCRIPT_CHECKOUT_ROOT/bin/lib/codex-review-criteria.sh"; codex_core_review_criteria_section "Reporting minimum" 2>/dev/null )"
    GOT_SECT="$(adoption_block)"
    [ -n "$WANT_SECT" ] && [ "$GOT_SECT" = "$WANT_SECT" ] && [ "$LAST" = "review_result: upheld" ] \
        && pass "A1-prompt-carries-reporting-minimum" \
        || fail "A1-prompt-carries-reporting-minimum" "the prompt must carry the Reporting minimum section between the ADOPTION CONDITIONS markers (last: '${LAST:-<none>}', section bytes want=${#WANT_SECT} got=${#GOT_SECT})"

    # crit_tree <dir> <criteria line>... — the script, its libraries and SSOTs, with a fixture criteria file.
    crit_tree() {
        local d="$1"; shift
        mkdir -p "$d/bin/github-issues/lib" "$d/bin/lib" "$d/skills/_shared"
        cp -f "$SCRIPT_CHECKOUT_ROOT"/bin/github-issues/*.sh "$d/bin/github-issues/"
        cp -rf "$SCRIPT_CHECKOUT_ROOT"/bin/github-issues/lib/. "$d/bin/github-issues/lib/"
        cp -rf "$SCRIPT_CHECKOUT_ROOT"/bin/lib/. "$d/bin/lib/"
        cp -f "$RWT" "$d/bin/"
        cp -f "$SCRIPT_CHECKOUT_ROOT/skills/_shared/severity.md" "$SCRIPT_CHECKOUT_ROOT/skills/_shared/issue-verdict-cascade.md" "$d/skills/_shared/"
        printf '%s\n' "$@" > "$d/skills/_shared/review-criteria.md"
    }
    RS_REAL="$RS"
    # A2: a copied tree whose criteria carry the section reviews and delivers that fixture body —
    # so A3's failure is the missing section alone, not a broken copy.
    crit_tree "$WORK/tree-ok" '# Fixture criteria' '## Other' 'other line' '## Reporting minimum' 'fixture bar one' 'fixture bar two' '## After' 'after line'
    RS="$WORK/tree-ok/bin/github-issues/review-survey-verdict-codex.sh"
    run_review A2
    got="$LAST|$(adoption_block | tr '\n' '/')"
    [ "$got" = "review_result: upheld|fixture bar one/fixture bar two/" ] && pass "A2-fixture-section-delivered" \
        || fail "A2-fixture-section-delivered" "want review_result: upheld|fixture bar one/fixture bar two/ (got: $got; stderr: $(head -c 300 "$CASE_DIR/stderr.txt" 2>/dev/null))"

    # A3: the same tree with no Reporting minimum section in the criteria file.
    crit_tree "$WORK/tree-nosect" '# Fixture criteria' '## Other' 'other line' '## After' 'after line'
    RS="$WORK/tree-nosect/bin/github-issues/review-survey-verdict-codex.sh"
    run_review A3
    # stopped_before_codex <case> <what> — FAILED, review_result invalid, and codex never launched.
    stopped_before_codex() {
        if [ ! -e "$ARGV" ] && [ "$LAST" = "review_result: invalid" ] && printf '%s\n' "$OUT" | grep -q 'FAILED'; then
            pass "$1"
        else
            fail "$1" "$2 must end FAILED with review_result invalid and never launch codex (last: '${LAST:-<none>}', codex launched: $([ -e "$ARGV" ] && echo yes || echo no))"
        fi
    }
    stopped_before_codex "A3-missing-section-fails-before-codex" "a criteria file without the section"
    # A4: the heading is present but its body is empty — no bar to judge against, so the same stop.
    crit_tree "$WORK/tree-emptysect" '# Fixture criteria' '## Reporting minimum' '' '## After' 'after line'
    RS="$WORK/tree-emptysect/bin/github-issues/review-survey-verdict-codex.sh"
    run_review A4
    RS="$RS_REAL"
    stopped_before_codex "A4-empty-section-fails-before-codex" "a Reporting minimum section with an empty body"
fi

echo ""
echo "=== U1-U8 (#3109): a failed codex run says why, and a usage limit stops the review ==="
# This codex also prints CODEX_MOCK_ERR to stderr. The mktemp plays another session: with LATE_RECORD
# set it records a limit once the review has passed its early check.
MOCKDIR="$WORK/bin-3109"; mkdir -p "$MOCKDIR"
cat > "$MOCKDIR/codex" <<'MOCK'
#!/usr/bin/env bash
printf '%s\n' "$@" > "$CODEX_ARGV_LOG"
cat > "$CODEX_PROMPT_LOG"
printf 'tokens used\n1,300\n%s\n' "${CODEX_MOCK_ERR:-}" >&2
cat "$CODEX_MOCK_OUT"
exit "${CODEX_MOCK_RC:-0}"
MOCK
printf '#!/usr/bin/env bash\n[ -z "${LATE_RECORD:-}" ] || printf "%%s" "$LATE_RECORD" > "$WORKFLOW_STATE_DIR/codex-usage-limit"\nexec %q "$@"\n' "$(command -v mktemp)" > "$MOCKDIR/mktemp"
chmod +x "$MOCKDIR/codex" "$MOCKDIR/mktemp"
RECORD="$WORKFLOW_STATE_DIR/codex-usage-limit"
IN_FORCE='{"class":"usage-limit","resetAt":"2099-12-10T00:00:00.000Z"}'
LIMIT_TEXT="USAGE-LIMIT: codex has reached its usage limit; reviews return to codex automatically after "
# failed_with <case> <detail prefix> — the last run ended invalid, with this detail in the artifact and the header.
failed_with() {
    local detail; detail="$(review_field "$FINAL" detail)"
    if [ "$LAST" = "review_result: invalid" ] && [ "$(review_field "$FINAL" status)" = "invalid" ] && [[ "$detail" == "$2"* ]] \
        && printf '%s\n' "$OUT" | grep -qxF -- "## Issue Verdict Review: FAILED — $detail"; then
        pass "$1"
    else
        fail "$1" "want detail '$2…' and a FAILED header with the same text (detail: '$detail'; last: '${LAST:-<none>}'; header: '${OUT%%$'\n'*}')"
    fi
}
if [ "$RS_PRESENT" != "yes" ]; then
    red "U-3109-failure-class"
else
    while IFS='|' read -r class error; do
        run_review "U1-$class" CODEX_MOCK_RC=1 CODEX_MOCK_ERR="$error"
        failed_with "U1-$class" "codex exited 1 ($class)"
    done <<'ROWS'
auth-401|ERROR: unexpected status 401 Unauthorized
model-error|ERROR: The model `gpt-x` does not exist
unclassified|ERROR: Selected model is at capacity. Please try a different model.
ROWS
    [ "$(grep -cxF -- '--sandbox' "$ARGV")|$(grep -A1 -xF -- '--sandbox' "$ARGV" | tail -n 1)" = "1|read-only" ] \
        && pass "U4-one-read-only-sandbox" || fail "U4-one-read-only-sandbox" "argv: $(tr '\n' ' ' < "$ARGV")"

    rm -f "$RECORD"
    run_review U5 CODEX_MOCK_RC=1 CODEX_MOCK_ERR="ERROR: You've hit your usage limit. Upgrade to Pro or try again at Dec 10th, 2099 6:21 PM."
    failed_with "U5-limit-met-by-the-run" "codex exited 1 (usage-limit): ${LIMIT_TEXT}2099-12-10 18:21 local time"

    printf '%s' "$IN_FORCE" > "$RECORD"
    run_review U6
    failed_with "U6-record-in-force" "$LIMIT_TEXT"
    stopped_before_codex "U7-record-in-force-launches-nothing" "a record in force"

    rm -f "$RECORD"
    run_review U8 LATE_RECORD="$IN_FORCE"
    failed_with "U8-record-made-after-the-early-check" "$LIMIT_TEXT"
    stopped_before_codex "U8-launches-nothing" "a record made after the early check"

    # U9: codex's stderr can quote private issue text, so only the class and the fixed text leave the run.
    rm -f "$RECORD"
    while IFS='|' read -r class error; do
        LOG_ARGS=(--log-dir "$WORK/log-$class")
        run_review "U9-$class" CODEX_MOCK_RC=1 CODEX_MOCK_ERR="CANARY-3109 body"$'\n'"ERROR: CANARY-3109 $error CANARY-3109"
        said="$(cat "$CASE_DIR/stderr.txt")"; logged="$(cat "$WORK/log-$class/verdict-review.log" 2>/dev/null)"
        [[ "$said" == *"codex exited 1 ($class)"* && "$logged" == *"detail=codex exited 1 ($class)"* && "$(review_field "$FINAL" detail)" == "codex exited 1 ($class)"* ]] \
            && pass "U9-$class-reported-everywhere" || fail "U9-$class-reported-everywhere" "stderr: '$said'; log: '$logged'; detail: '$(review_field "$FINAL" detail)'"
        [[ "$OUT$said$logged$(cat "$FINAL" "$RECORD" 2>/dev/null)" != *CANARY-3109* ]] \
            && pass "U9-$class-stderr-text-stays-inside" || fail "U9-$class-stderr-text-stays-inside" "the text codex wrote to stderr is in the output, the log, the artifact or the record"
    done <<'ROWS'
unclassified|the run stopped
usage-limit|You've hit your usage limit. Upgrade to Pro or try again at Dec 10th, 2099 6:21 PM.
ROWS
fi

echo ""; echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
