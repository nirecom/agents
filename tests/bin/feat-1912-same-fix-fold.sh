#!/usr/bin/env bash
# tests/bin/feat-1912-same-fix-fold.sh
# Tests: bin/github-issues/review-survey-verdict-codex.sh, bin/github-issues/lib/validate-review-verdict.js
# Tags: issue-create, verdict, review, same-fix, fold, artifact, scope:issue-specific, pwsh-not-required, TL2, verdict-disputed, issue-2225
# TL3 gap: a real `codex exec` block shape and a real reviewer's same_fix judgment (the mock is scripted).
# Mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

# same_fix lives in survey{} (always preserved), review{} (the reviewer's, null without a usable
# review) and the top level. Since #2225 every status — disputed included — holds the survey's
# value at top level; both survey polarities are exercised so a hard-coded constant cannot pass.

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
node_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

CODEX_SH="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/review-survey-verdict-codex.sh"
RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

if [ ! -f "$CODEX_SH" ]; then
    fail "F0-script-present" "review-survey-verdict-codex.sh not found at $CODEX_SH"
    echo ""
    echo "Results: $PASS passed, $FAIL failed"
    exit 1
fi
if ! command -v node >/dev/null 2>&1; then
    echo "SKIP: node not available — the fold is implemented in node and cannot be exercised"
    exit 77
fi

WORK="$(mktemp -d)"; readonly WORK
trap 'rm -rf "$WORK"' EXIT
# A codex usage-limit record in the real state dir would stop the mock from ever being launched.
harness_isolate "$WORK/iso"
MOCKDIR="$WORK/bin"; mkdir -p "$MOCKDIR"

# --- fixtures ---------------------------------------------------------------------------

cat > "$WORK/write-artifact.js" <<'JS'
"use strict";
const fs = require("fs");
const a = {
  schema_version: 3,
  proposal: { title: "P", background: "B", changes: "C" },
  verdict: process.env.VERDICT, target: null, children: [], related: [],
  reason: "survey reason",
  relations_mode: "batched", relation_errors: [],
  candidates: [
    { number: 10, title: "c10", state: "open", labels: [], body: "b10",
      relation_status: "resolved", parent_number: null, parent_is_meta: false, has_sub_issues: false }
  ]
};
if (process.env.SF === "string") a.same_fix = "true";
else if (process.env.SF !== "omit") a.same_fix = process.env.SF === "true";
if (process.env.VERDICT === "reopen") a.target = 10;
fs.writeFileSync(process.argv[2], JSON.stringify(a, null, 2));
JS

# The value at <js-path>, JSON-encoded so `false`, `null` and absent stay distinguishable
# rather than collapsing to three empties.
cat > "$WORK/jval.js" <<'JS'
"use strict";
const fs = require("fs");
let o = null, ok = true;
try { o = JSON.parse(fs.readFileSync(process.argv[2], "utf8")); } catch (e) { ok = false; }
if (!ok) {
  process.stdout.write("<unparseable>");
} else {
  const v = process.argv[3].split(".").reduce((acc, k) => (acc == null ? undefined : acc[k]), o);
  process.stdout.write(v === undefined ? "<absent>" : JSON.stringify(v));
}
JS

# write_artifact <path> <verdict> <same_fix> — minimal complete survey artifact. <same_fix> takes
# `true`, `false`, `omit` (leave the field out entirely) or `string` (the string "true").
write_artifact() { SF="$3" VERDICT="$2" node "$(node_path "$WORK/write-artifact.js")" "$(node_path "$1")"; }

# write_mock_codex <mode> <review-json> — mode `ok` emits the block, `fail` exits non-zero
# without emitting anything (the transport failure that drives the `invalid` fold).
write_mock_codex() {
    local mode="$1" review="$2"
    if [ "$mode" = "fail" ]; then
        printf '%s\n' '#!/usr/bin/env bash' 'cat > /dev/null' 'echo "codex: simulated failure" >&2' 'exit 3' \
            > "$MOCKDIR/codex"
    else
        {
            printf '%s\n' '#!/usr/bin/env bash' 'cat > /dev/null' "printf '%s\\n' 'FINAL_VERDICT_JSON:'"
            printf "printf '%%s\\\\n' '%s'\n" "$review"
        } > "$MOCKDIR/codex"
    fi
    chmod +x "$MOCKDIR/codex"
}

# run_review <artifact> <out> — the script under test, with the mock reviewer on PATH.
run_review() {
    PATH="$MOCKDIR:$PATH" "$RWT" 60 bash "$CODEX_SH" --artifact "$1" --out "$2" --no-log >/dev/null 2>&1
}

# jval <file> <js-path>
jval() { node "$(node_path "$WORK/jval.js")" "$(node_path "$1")" "$2" 2>/dev/null; }

# assert_field <case> <file> <js-path> <want-json>
assert_field() {
    local cid="$1" f="$2" path="$3" want="$4" got
    got="$(jval "$f" "$path")"
    if [ "$got" = "$want" ]; then
        pass "${cid}"
    else
        fail "${cid}" "$path: want $want, got $got"
    fi
}

REVIEW_REOPEN_TRUE='{"verdict":"reopen","target":10,"children":[],"related":[],"reason":"one fix covers both","worth_filing":true,"same_fix":true}'
REVIEW_NONE_FALSE='{"verdict":"none","target":null,"children":[],"related":[],"reason":"nothing matches","worth_filing":true,"same_fix":false}'

# F1 (#2225). Survey none/false vs reviewer reopen/true: the verdict differs, so the fold is
# `disputed`; the reviewer's answer lives under review{} and the top level stays the survey's.
case_begin "disputed-top-level-holds-survey-same-fix" "bin/github-issues/review-survey-verdict-codex.sh"
ART="$WORK/a1.json"; OUT="$WORK/o1.json"
write_artifact "$ART" none false
write_mock_codex ok "$REVIEW_REOPEN_TRUE"
run_review "$ART" "$OUT"
if [ -f "$OUT" ]; then
    pass "F1-final-artifact-written"
else
    fail "F1-final-artifact-written" "no artifact at $OUT — every assertion below is unreachable"
fi
assert_field F1a-status-disputed          "$OUT" review.status  '"disputed"'
assert_field F1b-top-level-holds-survey   "$OUT" same_fix       'false'
assert_field F1c-review-object-records-it "$OUT" review.same_fix 'true'
# The survey's own answer is not overwritten — that is why `survey{}` exists.
assert_field F1d-survey-object-preserved  "$OUT" survey.same_fix 'false'
# The top-level verdict stays the survey's too — a disputed fold never adopts the review's.
assert_field F1e-verdict-survey-kept      "$OUT" verdict        '"none"'
case_end

case_begin "upheld-top-level-holds-survey-same-fix" "bin/github-issues/review-survey-verdict-codex.sh"
ART="$WORK/a2.json"; OUT="$WORK/o2.json"
write_artifact "$ART" none false
write_mock_codex ok "$REVIEW_NONE_FALSE"
run_review "$ART" "$OUT"
assert_field F2a-status-upheld            "$OUT" review.status  '"upheld"'
assert_field F2b-top-level-held           "$OUT" same_fix       'false'
assert_field F2c-survey-object-preserved  "$OUT" survey.same_fix 'false'
# `upheld` carries a real review, so review.same_fix is a boolean; null is reserved for
# "there was no usable review".
assert_field F2d-review-object-not-null   "$OUT" review.same_fix 'false'
case_end

# F3. The reviewer exits non-zero; nothing it printed is trusted, so the survey's verdict
# reaches the caller unchanged.
case_begin "invalid-holds-survey-false-and-review-null" "bin/github-issues/review-survey-verdict-codex.sh"
ART="$WORK/a3.json"; OUT="$WORK/o3.json"
write_artifact "$ART" none false
write_mock_codex fail ""
run_review "$ART" "$OUT"
assert_field F3a-status-invalid           "$OUT" review.status  '"invalid"'
assert_field F3b-top-level-held-false     "$OUT" same_fix       'false'
assert_field F3c-survey-object-preserved  "$OUT" survey.same_fix 'false'
# null, not false: "the reviewer said no" must stay distinguishable from "no reviewer".
assert_field F3d-review-same-fix-null     "$OUT" review.same_fix 'null'
case_end

# Same fold, opposite survey value — a fold hard-coded to `false` passes F3b, fails here.
case_begin "invalid-holds-survey-true-and-review-null" "bin/github-issues/review-survey-verdict-codex.sh"
ART="$WORK/a4.json"; OUT="$WORK/o4.json"
write_artifact "$ART" reopen true
write_mock_codex fail ""
run_review "$ART" "$OUT"
assert_field F3e-status-invalid           "$OUT" review.status  '"invalid"'
assert_field F3f-top-level-held-true      "$OUT" same_fix       'true'
assert_field F3g-survey-object-true       "$OUT" survey.same_fix 'true'
assert_field F3h-review-same-fix-null     "$OUT" review.same_fix 'null'
assert_field F3i-verdict-held             "$OUT" verdict        '"reopen"'
case_end

# F4. Pre-#1912 artifacts (schema 2) have no same_fix. The fold must yield `null` (unknown),
# not a manufactured `false` indistinguishable from a reviewed answer.
case_begin "survey-without-same-fix-folds-to-null" "bin/github-issues/review-survey-verdict-codex.sh"
ART="$WORK/a5.json"; OUT="$WORK/o5.json"
write_artifact "$ART" none omit
write_mock_codex fail ""
run_review "$ART" "$OUT"
assert_field F4a-survey-object-null       "$OUT" survey.same_fix 'null'
assert_field F4b-top-level-null           "$OUT" same_fix        'null'
assert_field F4c-review-same-fix-null     "$OUT" review.same_fix 'null'
case_end

# F5. The fold's `typeof === "boolean"` guard turns a string that slipped past an older
# validator into null, not a truthy value every downstream `if (same_fix)` reads as true.
case_begin "non-boolean-same-fix-is-normalised" "bin/github-issues/review-survey-verdict-codex.sh"
ART="$WORK/a6.json"; OUT="$WORK/o6.json"
write_artifact "$ART" none string
write_mock_codex fail ""
run_review "$ART" "$OUT"
assert_field F5a-string-same-fix-becomes-null "$OUT" survey.same_fix 'null'
assert_field F5b-top-level-not-truthy-string  "$OUT" same_fix        'null'
case_end

# F6. The upheld/disputed decision compares verdict/target/children/related, not same_fix —
# so a same_fix-only disagreement would fold as `upheld`. It cannot: such a disagreement
# requires a contradictory SURVEY pair, which the validator rejects before the comparison
# (a guarantee that lives in another file). If that cross-check is ever relaxed, F6a
# flips to "upheld" and says so.
case_begin "contradictory-survey-is-never-upheld" "bin/github-issues/lib/validate-review-verdict.js"
ART="$WORK/a7.json"; OUT="$WORK/o7.json"
write_artifact "$ART" none true
write_mock_codex ok "$REVIEW_NONE_FALSE"
run_review "$ART" "$OUT"
assert_field F6a-contradictory-survey-not-upheld "$OUT" review.status   '"invalid"'
assert_field F6b-no-review-value-recorded        "$OUT" review.same_fix 'null'
# The contradiction is preserved, not repaired — the fold holds the survey verbatim, and
# repairing here would hide a broken survey from the operator.
assert_field F6c-top-level-keeps-survey-true     "$OUT" same_fix        'true'
assert_field F6d-survey-object-keeps-true        "$OUT" survey.same_fix 'true'
case_end

# --- Paired gaps (Pattern 3, skills/_shared/test-design/protection-fix-tests.md) ---------
# SKIPPED: the `skipped` fold status (codex absent from PATH).
# Because: removing codex from PATH at TL2 empties PATH (node and bash go too), so the
#          no-node copy path runs and writes no `review` object to assert on.
# L3 gap:  only a host without codex exercises it; it shares the `else` arm with `invalid` (F3/F4).
# SKIPPED: whether the confirm gate and the issue body read the top-level same_fix.
# Because: those consumers live in the skill prompt, not in a callable script.
# L3 gap:  only a full /issue-create run shows the folded value reaching a human decision.

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
