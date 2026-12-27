#!/usr/bin/env bash
# Tests: bin/lib/review-groups/run.sh, bin/review-code-codex, bin/lib/review-groups/manifest.js, bin/lib/review-groups/settle.js
# Tags: TL2, scope:common, review-groups, codex-reviewer, codex, mcp-fs, security-code, pwsh-not-required, test-lang-exception:e2e
#
# A code review whose diff is past CODEX_REVIEW_MAX_DIFF_LINES runs once per file group (#3337). The real
# review-code-codex runs in a real repo; only the codex CLI is the shared fake. What the review loop does
# with the result is in review-groups-run-loop.sh; the text of prompt.js is in review-groups-prompt.js.
# TL3 gap (what this test does NOT catch):
# - a real model paging through read_review_diff to the last line
# Closest-to-action mitigation: none — no bin/check-verification-gate.sh category covers codex; TL3-review-groups-codex.sh runs a real one.
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh"
CXF_TMP="$(make_tmp)"
readonly CXF_TMP
trap 'cd / 2>/dev/null; rm -rf "$CXF_TMP"' EXIT
harness_isolate "$CXF_TMP/iso"
# shellcheck source=tests/lib/codex-reviewer-fixture.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture.sh"
cxf_isolate
# shellcheck source=tests/lib/codex-reviewer-fixture/callers.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture/callers.sh"
# shellcheck source=tests/bin/review-groups-run/_lib.sh
. "$AGENTS_ROOT/tests/bin/review-groups-run/_lib.sh"

SCOPE="$CXF_TMP/scope-out.tsv"
PRIOR="$CXF_TMP/prior.txt"
CONTEXT="$CXF_TMP/context.md"
ANCHORS="$CXF_TMP/anchors.txt"
printf '### Prior open concerns (reference these IDs)\n- C7 [HIGH] OPEN the prior concern text\n' > "$PRIOR"
# The ledger row holds only the hash of its place; the delta row pairs that hash with the path.
printf '%s\n' 'C7|HIGH|open|1|1|0a1b2c3d|a1a1a1a1|review-code-codex|review-code-codex|-|the prior concern text' \
    '-|HIGH|0a1b2c3d|a1a1a1a1|security|review-code-codex|two.txt#x|the prior concern text' > "$ANCHORS"
printf 'the intent of this change\n' > "$CONTEXT"
finding() { printf '## Concern Delta\n\n%s\n' "$1"; }

case_begin "one-group-takes-the-same-path" "bin/lib/review-groups/run.sh"
cxf_reset "$CXF_LOG_DIR"
rgt_repo one one.txt:3 two.txt:3
rgt_code --scope-out "$SCOPE" --concerns-file "$PRIOR" --context "$CONTEXT"
P1="$(rgt_prompt 1)"
ck "codex reviews once" 1 "$(cxf_calls "$CXF_LOG_DIR")"
ck_has "the review is performed" "## Codex Review: PERFORMED" "$CXF_OUT"
SCOPE_KINDS="$(printf '%s\n' "$CXF_OUT" | sed -n 's/^## Codex Review Scope: \([A-Z-]*\).*/\1/p')"
ck_has "the scope lines name the model" "MODEL" "$SCOPE_KINDS"
ck "one whole group has no TRUNCATED, WITHHELD, BASE-* or GROUPED line" "" "$(printf '%s\n' "$SCOPE_KINDS" | grep -vxE 'MODEL|UNREAD')"
ck_lacks "the prompt carries no diff line" "one.txt line 1" "$P1"
ck_has "the prompt names the first file" "one.txt" "$P1"
ck_has "the prompt names the second file" "two.txt" "$P1"
ck_has "the prompt names the tool that returns a diff" "read_review_diff" "$P1"
ck_has "the prompt carries the prior concern" "the prior concern text" "$P1"
ck_has "the prompt carries the context" "the intent of this change" "$P1"
ck_has "the first diff comes through the tool" "+one.txt line 3" "$(rgt_seen)"
ck_has "the second diff comes through the tool" "+two.txt line 3" "$(rgt_seen)"
ck "both files are recorded as reviewed" "one.txt two.txt" "$(rgt_scope "$SCOPE" ADOPTED)"
rgt_gone "the manifest directory is removed after a review"
case_end

case_begin "a-delta-review-sends-only-the-change" "bin/review-code-codex"
cxf_reset "$CXF_LOG_DIR"
TREE="$(git -C "${CXF_REPO:?}" rev-parse 'HEAD^{tree}')"
printf 'a later edit\n' >> "$CXF_REPO/two.txt"
rgt_code --scope-out "$SCOPE" --baseline-tree "$TREE" --baseline-head "$(git -C "${CXF_REPO:?}" rev-parse HEAD)" --concerns-file "$PRIOR"
ck_has "the review is performed" "## Codex Review: PERFORMED" "$CXF_OUT"
ck_lacks "the prompt carries no diff line" "a later edit" "$(rgt_prompt 1)"
ck_has "the prompt carries the prior concern" "the prior concern text" "$(rgt_prompt 1)"
ck_has "the change comes through the tool" "+a later edit" "$(rgt_seen)"
ck_lacks "an unchanged file does not" "one.txt line" "$(rgt_seen)"
ck "only the changed file is recorded" "two.txt" "$(rgt_scope "$SCOPE" ADOPTED)"
case_end

# From here on two 20-line files are past the budget of one group.
export CODEX_REVIEW_MAX_DIFF_LINES=40

case_begin "two-groups-end-in-one-complete-review" "bin/lib/review-groups/run.sh"
cxf_reset "$CXF_LOG_DIR"
rgt_repo two one.txt:20 two.txt:20
CXF_REPLY_1="$(finding '- [MEDIUM] C7 | two.txt#x | security | the prior concern text')"
CXF_REPLY_2="$(finding '- [HIGH] C7 | two.txt#x | security | the prior concern text')"
export CXF_REPLY_1 CXF_REPLY_2
rgt_code --scope-out "$SCOPE" --concerns-file "$PRIOR" --concern-anchors "$ANCHORS"
ck "codex reviews once per group" 2 "$(cxf_calls "$CXF_LOG_DIR")"
ck "the answer has one status heading" 1 "$(rgt_headings "$CXF_OUT")"
ck_has "the review is performed" "## Codex Review: PERFORMED" "$CXF_OUT"
ck_has "the scope line counts groups and files" "## Codex Review Scope: GROUPED — 2 groups, 2/2 files" "$CXF_OUT"
ck_lacks "a complete review is not truncated" "TRUNCATED" "$CXF_OUT"
ck "each file belongs to one group" "one.txt two.txt" "$(printf '%s\n%s\n' "$(rgt_mine 1)" "$(rgt_mine 2)" | sort | paste -sd' ' -)"
for n in 1 2; do
    P="$(rgt_prompt "$n")"
    ck_has "group $n: the prompt names one.txt" "one.txt" "$P"
    ck_has "group $n: the prompt names two.txt" "two.txt" "$P"
    ck_has "group $n: the prompt carries the prior concern" "the prior concern text" "$P"
    ck_lacks "group $n: the prompt carries no diff line" " line 20" "$P"
    if [ "$(rgt_mine "$n")" = two.txt ]; then own=1; else own=0; fi
    ck "group $n: C7 belongs to the group that holds two.txt" "$own" "$(printf '%s\n' "$P" | grep -c "C7: group $n (this group)")"
done
ck_has "the whole diff of one.txt was returned" "+one.txt line 20" "$(rgt_seen)"
ck_has "the whole diff of two.txt was returned" "+two.txt line 20" "$(rgt_seen)"
ck "a concern both groups raise is one line" 1 "$(printf '%s\n' "$CXF_OUT" | grep -c 'C7 |')"
ck_has "its higher severity stays" "[HIGH] C7 |" "$CXF_OUT"
ck "both files are recorded as reviewed" "one.txt two.txt" "$(rgt_scope "$SCOPE" ADOPTED)"
rgt_gone "the manifest directory is removed after a grouped review"
case_end

case_begin "a-failed-group-fails-the-review" "bin/lib/review-groups/run.sh"
rgt_repo three one.txt:20 two.txt:20 zzz.txt:20
while IFS='|' read -r label knob value secs reason; do
    cxf_reset "$CXF_LOG_DIR"
    export "$knob=$value"
    CODEX_TIMEOUT_SECS="$secs" rgt_code
    ck "$label: the third group is not reviewed" 2 "$(cxf_calls "$CXF_LOG_DIR")"
    ck_has "$label: the review names the group that failed and why" "## Codex Review: FAILED — group 2/3: $reason" "$CXF_OUT"
    ck_lacks "$label: it is not reported as performed" "PERFORMED" "$CXF_OUT"
    ck "$label: the answer has one status heading" 1 "$(rgt_headings "$CXF_OUT")"
    rgt_gone "$label: the manifest directory is removed"
done <<'TABLE'
codex exits 1|CXF_RC_2|1|30|codex exec exit code 1
codex times out|CXF_SLEEP_2|20|3|timeout (3s)
a group that read none of its diffs|CXF_MCP_2|diff-none|30|no assigned diff was read
TABLE
case_end

# dropped_case <label> <path> <reason> <n>/<total> — the review ends PERFORMED with <path> left out.
dropped_case() {
    ck_has "$1: the review is performed" "## Codex Review: PERFORMED" "$CXF_OUT"
    ck_has "$1: the scope is truncated" "## Codex Review Scope: TRUNCATED — $4 changed files were reviewed. Coverage is INCOMPLETE" "$CXF_OUT"
    ck_has "$1: the file is named" "Dropped (1): $2" "$CXF_OUT"
    ck_has "$1: under its reason" "$3: $2" "$(rgt_dropped "$CXF_OUT")"
    ck "$1: the file is recorded as Dropped" "$2" "$(rgt_scope "$SCOPE" DROPPED)"
}

case_begin "a-diff-that-did-not-come-back-is-unserved" "bin/lib/review-groups/run.sh"
rgt_repo unserved one.txt:5 two.txt:5
while IFS='|' read -r label events reply; do
    cxf_reset "$CXF_LOG_DIR"
    export CXF_MCP="$events" CXF_REPLY="$reply"$'\n\n## Concern Delta\n\n(none)'
    rgt_code --scope-out "$SCOPE"
    dropped_case "$label" two.txt unserved 1/2
    ck "$label: the other file is recorded as reviewed" one.txt "$(rgt_scope "$SCOPE" ADOPTED)"
done <<'TABLE'
the file was not read|diff=one.txt|
only a part of it was read|diff=one.txt diff-first-line=two.txt|
the reviewer declares it unread|diff-ok|UNREVIEWED: two.txt
TABLE
case_end

case_begin "an-answer-without-a-concern-list-fails-the-review" "bin/lib/review-groups/run.sh"
rgt_repo no-list one.txt:3
for reply in APPROVED "Nothing concerning found."; do
    cxf_reset "$CXF_LOG_DIR"
    export CXF_REPLY="$reply"
    rgt_code
    ck_has "$reply: the review fails" "## Codex Review: FAILED — " "$CXF_OUT"
    ck_has "$reply: the reason names the missing list" "gave no concern list" "$CXF_OUT"
done
case_end

case_begin "only-the-listed-plan-files-are-offered" "bin/review-code-codex"
rgt_repo plans one.txt:3
printf 'the text of the plan\n' > "$CXF_TMP/plan-outline.md"
printf '[{"name":"outline","path":"%s"}]\n' "$(cygpath -m "$CXF_TMP/plan-outline.md" 2>/dev/null || printf '%s' "$CXF_TMP/plan-outline.md")" > "$CONTEXT.plan-files.json"
while IFS='|' read -r label flag want names; do
    cxf_reset "$CXF_LOG_DIR"
    export CXF_MCP="diff-ok plan-read"
    if [ "$flag" = yes ]; then set -- --plan-files "$CONTEXT.plan-files.json"; else set --; fi
    rgt_code --context "$CONTEXT" "$@"
    ck "$label: the plan files of the manifest" "$want" "$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).plan_files.length)' "$CXF_LOG_DIR/seen.manifest")"
    ck "$label: the report says what was read" "- group 1/1: $names" "$(printf '%s\n' "$CXF_OUT" | grep '^- group ')"
done <<'TABLE'
the list is passed|yes|1|outline
the list only lies next to the context|no|0|none
TABLE
rm -f "$CONTEXT.plan-files.json"
set --
case_end

case_begin "a-file-past-the-budget-is-oversize" "bin/lib/review-groups/run.sh"
cxf_reset "$CXF_LOG_DIR"
rgt_repo oversize one.txt:5 two.txt:100
rgt_code --scope-out "$SCOPE"
dropped_case "next to a small file" two.txt oversize 1/2
ck_lacks "no line of it is sent" "two.txt line" "$(rgt_seen)"
ck "it is named on stderr with the lines of its diff" "yes" "$(printf '%s\n' "$CXF_ERR" | grep -q 'two\.txt.*106\|106.*two\.txt' && echo yes || echo no)"
cxf_reset "$CXF_LOG_DIR"
rgt_repo only-oversize two.txt:100
rgt_code --scope-out "$SCOPE"
ck "a review with no file left still calls codex once" 1 "$(cxf_calls "$CXF_LOG_DIR")"
dropped_case "alone" two.txt oversize 0/1
case_end

case_begin "an-empty-diff-starts-no-review" "bin/review-code-codex"
cxf_reset "$CXF_LOG_DIR"
rgt_repo empty
rgt_code
ck "codex is not called" 0 "$(cxf_calls "$CXF_LOG_DIR")"
ck_has "the review is skipped" "## Codex Review: SKIPPED — empty diff" "$CXF_OUT"
case_end

case_begin "a-file-edited-during-the-review-keeps-the-version-shown" "bin/lib/review-groups/run.sh"
cxf_reset "$CXF_LOG_DIR"
rgt_repo edited one.txt:20 two.txt:20
SHOWN="$(git -C "${CXF_REPO:?}" rev-parse HEAD:two.txt)"
export CXF_MCP_1="edit=two.txt"
rgt_code --scope-out "$SCOPE"
ck_has "precondition: the edit happened" "edited during the review" "$(cat "$CXF_REPO/two.txt")"
ck_lacks "the later edit is not shown" "edited during the review" "$(rgt_seen)"
ck "the recorded version is the one shown" "$SHOWN" "$(awk -F'\t' '$1 == "ADOPTED" && $2 == "two.txt" { print $3 }' "$SCOPE")"
case_end

case_begin "an-unknown-record-line-changes-nothing" "bin/lib/review-groups/run.sh"
cxf_reset "$CXF_LOG_DIR"
export CXF_MCP="diff-ok unknown-record"
rgt_code
ck_has "the review is performed" "## Codex Review: PERFORMED" "$CXF_OUT"
ck_has "and complete" "2 groups, 2/2 files" "$CXF_OUT"
case_end

case_begin "a-plan-that-lists-a-file-twice-stops-before-codex" "bin/lib/review-groups/run.sh"
cxf_reset "$CXF_LOG_DIR"
rgt_break_plan
rgt_code
rgt_mend_plan
ck_has "the review fails with the mismatch" "## Codex Review: FAILED — GROUP-PLAN-MISMATCH" "$CXF_OUT"
ck "codex is not called" 0 "$(cxf_calls "$CXF_LOG_DIR")"
case_end

case_begin "a-plan-review-and-a-fix-check-take-no-groups" "bin/lib/review-groups/run.sh"
while IFS='|' read -r who body; do
    cxf_reset "$CXF_LOG_DIR"
    cxf_run "$who" "$CXF_REPO"
    ck "$who: codex runs once" 1 "$(cxf_calls "$CXF_LOG_DIR")"
    ck_has "$who: the reviewed text is still in the prompt" "$body" "$(rgt_prompt 1)"
    ck_lacks "$who: the prompt sends nobody to the review tools" "read_review_diff" "$(rgt_prompt 1)"
    ck "$who: the server is given no manifest" "(absent)" "$(rgt_manifest_path 1)"
    ck_lacks "$who: no group is reported" "GROUPED" "$CXF_OUT"
done <<'TABLE'
plan|1. edit a.txt
confirm|the reviewed plan body
TABLE
case_end

case_begin "a-stopped-review-leaves-no-diff-behind" "bin/lib/review-groups/run.sh"
for sig in TERM INT; do
    cxf_reset "$CXF_LOG_DIR"
    export CXF_SLEEP=4
    rgt_stop_code "$sig"
    ck_lacks "$sig: the review did not end by itself" "PERFORMED" "$(cat "$CXF_TMP/sig.out")"
    rgt_gone "$sig: the manifest directory is removed"
done
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
