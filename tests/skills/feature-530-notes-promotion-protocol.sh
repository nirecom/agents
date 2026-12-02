#!/usr/bin/env bash
# tests/skills/feature-530-notes-promotion-protocol.sh
# Tests: skills/_shared/notes-promotion.md, skills/worktree-end/SKILL.md, skills/session-close/SKILL.md, skills/issue-close-finalize/SKILL.md, skills/issue-create/SKILL.md, rules/mid-workflow-findings.md
# Tags: notes-promotion, worktree-notes, skill-orchestration, static, prompt-contract, TL1, scope:issue-specific, follow-up-consultation, issue-3198
#
# Issue #530 — one shared WORKTREE_NOTES.md promotion protocol (skills/_shared/notes-promotion.md)
# referenced by worktree-end WE-11, session-close SC-8, and the issue-close-finalize residual pass.
# TL1 (static prompt text); CLI behavior: tests/bin/feature-530-notes-promotion-triage-flow.sh
# and tests/bin/feature-worktree-end-step55-promotion.sh.
# lang-check: ignore — the Japanese strings below are intentional fixture/probe data (bilingual regex alternatives and ja accept/reject samples).

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

SHARED_REL="skills/_shared/notes-promotion.md"
SHARED_MD="$SCRIPT_CHECKOUT_ROOT/$SHARED_REL"
WE_MD="$SCRIPT_CHECKOUT_ROOT/skills/worktree-end/SKILL.md"
SC_MD="$SCRIPT_CHECKOUT_ROOT/skills/session-close/SKILL.md"
ICF_MD="$SCRIPT_CHECKOUT_ROOT/skills/issue-close-finalize/SKILL.md"
IC_MD="$SCRIPT_CHECKOUT_ROOT/skills/issue-create/SKILL.md"
MWF_MD="$SCRIPT_CHECKOUT_ROOT/rules/mid-workflow-findings.md"

# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPD="$(mktemp -d 2>/dev/null || echo "${TMPDIR:-/tmp}/np-protocol-$$")"
mkdir -p "$TMPD"
trap 'rm -rf "$TMPD"' EXIT

# Print the markdown section containing the first line that carries `needle`:
# from its nearest preceding heading up to (not including) the next heading of
# the same-or-shallower depth. Exit 1 when the needle is absent, so a caller can
# distinguish "not documented" from "documented but wrong".
read -r -d '' SECTION_AWK <<'AWK'
        function depth_of(l,   d) { d = 0; while (substr(l, d + 1, 1) == "#") d++; return d }
        { line[NR] = $0 }
        END {
            target = 0
            for (i = 1; i <= NR; i++) if (index(line[i], needle) > 0) { target = i; break }
            if (target == 0) exit 1
            start = 0
            for (i = target; i >= 1; i--) if (line[i] ~ /^#+ /) { start = i; break }
            if (start == 0) start = 1
            d0 = depth_of(line[start])
            end = NR
            for (i = start + 1; i <= NR; i++) {
                if (line[i] ~ /^#+ / && depth_of(line[i]) <= d0) { end = i - 1; break }
            }
            for (i = start; i <= end; i++) print line[i]
        }
AWK
extract_section_containing() { awk -v needle="$2" "$SECTION_AWK" "$1"; }

# ===========================================================================
# Group A — the shared protocol file exists and states its contract
# ===========================================================================
group_shared_protocol_exists() {
    if [ ! -f "$SHARED_MD" ]; then
        fail "A1: $SHARED_REL does not exist"
        return 1
    fi
    pass "A1: $SHARED_REL exists"
    return 0
}

group_shared_three_execution_points() {
    [ -f "$SHARED_MD" ] || { fail "A2: $SHARED_REL missing"; return; }
    local missing="" c
    for c in worktree-end session-close issue-close-finalize; do
        grep -qF -- "--caller $c" "$SHARED_MD" || missing="$missing --caller=$c"
    done
    if [ -z "$missing" ]; then
        pass "A2: $SHARED_REL names all three execution points by --caller value"
    else
        fail "A2: execution-point table incomplete" "missing:$missing"
    fi
}

group_shared_skip_conditions() {
    [ -f "$SHARED_MD" ] || { fail "A3: $SHARED_REL missing"; return; }
    local missing=""
    # 1. non-interactive session
    grep -qiE 'non-interactive' "$SHARED_MD" || missing="$missing non-interactive"
    # 2. non-GitHub remote — named via the probe that decides it
    grep -qF 'is-github-dotcom-remote' "$SHARED_MD" || missing="$missing non-github-remote"
    # 3. user explicitly defers
    grep -qiE 'defer' "$SHARED_MD" || missing="$missing user-defer"
    # 4. resolve-driven skip (ownership hand-off or unresolvable notes path)
    grep -qE 'notes-path-unresolved|owned-by-session-close' "$SHARED_MD" \
        || missing="$missing resolve-skip"
    if [ -z "$missing" ]; then
        pass "A3: $SHARED_REL documents all four skip conditions"
    else
        fail "A3: skip-condition list incomplete" "missing:$missing"
    fi
}

group_shared_delegates_to_resolve() {
    [ -f "$SHARED_MD" ] || { fail "A4: $SHARED_REL missing"; return; }
    local has_resolve has_bin
    has_resolve=0; has_bin=0
    grep -qE '(^|[^a-z-])resolve([^a-z-]|$)' "$SHARED_MD" && has_resolve=1
    grep -qF 'worktree-notes-triage' "$SHARED_MD" && has_bin=1
    if [ "$has_resolve" -eq 1 ] && [ "$has_bin" -eq 1 ]; then
        pass "A4: $SHARED_REL delegates ownership/path decisions to the triage \`resolve\` subcommand"
    else
        fail "A4: resolve delegation not documented" "resolve=$has_resolve triage-bin=$has_bin"
    fi
}

# NP-11: ManualReminders are surfaced to the user in chat, never filed as issues.
group_shared_manual_reminders_read_aloud() {
    [ -f "$SHARED_MD" ] || { fail "A5: $SHARED_REL missing"; return; }
    local hit
    hit="$(grep -n 'ManualReminders' "$SHARED_MD" \
           | grep -iE 'read|aloud|surface|chat|報告|読み上げ' | head -1)"
    if [ -n "$hit" ]; then
        pass "A5: $SHARED_REL documents reading ## ManualReminders aloud to the user (NP-11)"
    else
        fail "A5: no ManualReminders read-aloud directive found" \
             "grep 'ManualReminders' hits: $(grep -c 'ManualReminders' "$SHARED_MD" 2>/dev/null || echo 0)"
    fi
}

# ===========================================================================
# Group B — the three callsites reference the shared protocol
# ===========================================================================
group_callsites_reference_shared() {
    local rel path label
    for entry in "skills/worktree-end/SKILL.md|WE-11" \
                 "skills/session-close/SKILL.md|SC-8" \
                 "skills/issue-close-finalize/SKILL.md|ICF-residual"; do
        rel="${entry%%|*}"; label="${entry##*|}"
        path="$SCRIPT_CHECKOUT_ROOT/$rel"
        if [ ! -f "$path" ]; then
            fail "B/$label: $rel missing"
            continue
        fi
        if grep -qF "$SHARED_REL" "$path"; then
            pass "B/$label: $rel references $SHARED_REL"
        else
            fail "B/$label: $rel does not reference $SHARED_REL"
        fi
    done
}

# ===========================================================================
# Group C — WE-11 no longer asks the user (promotion is unconditional there)
# ===========================================================================
group_we11_no_askuserquestion() {
    [ -f "$WE_MD" ] || { fail "C1: worktree-end/SKILL.md missing"; return; }
    local block
    if ! block="$(extract_section_containing "$WE_MD" '### WE-11')"; then
        fail "C1: no '### WE-11' heading found in worktree-end/SKILL.md"
        return
    fi
    if printf '%s\n' "$block" | grep -qF 'AskUserQuestion'; then
        fail "C1: WE-11 block still contains AskUserQuestion" \
             "$(printf '%s\n' "$block" | grep -nF 'AskUserQuestion' | head -2)"
    else
        pass "C1: WE-11 block contains no AskUserQuestion"
    fi
}

# ===========================================================================
# Group D — defer-type wording removed from the filing instructions
# ===========================================================================
# Sentence-level oracle: rejects (1) a sentence deferring the FILING (filing + defer, no
# implementation) and (2) an ambiguous deferral naming neither filing, implementation, nor work.
# "Implementation will require a separate session" is accepted. Known limit: one sentence that
# defers the filing while also naming the implementation is accepted (sentence-scoped exemption).
FILING_RE='/issue-create|file the issue|file it|filing|起票'
DEFER_RE='separate session|next session|another session|later|別セッション|後で|次のセッション'
IMPL_RE='implementation|implement|実装'
# Verbs that name the deferred WORK (as opposed to the filing). A deferring
# sentence anchored on one of these is unambiguous prose, not a violation.
WORK_RE='address|work on|worked on|working on|works on|fix|resolve|handle|tackle|対応|着手|作業'

# defer_verdict <text> -> "ok" | "violation: <sentence>"
read -r -d '' DEFER_AWK <<'AWK'
            {
                s = tolower($0)
                if (s !~ defer) next
                gsub(/^[ \t]+|[ \t]+$/, "", $0)
                if (s ~ filing && s !~ impl) {
                    print "violation: " $0
                    found = 1
                    exit
                }
                if (s !~ filing && s !~ impl && s !~ work) {
                    print "violation (ambiguous — defers without naming what): " $0
                    found = 1
                    exit
                }
            }
            END { if (!found) print "ok" }
AWK
defer_verdict() {
    printf '%s\n' "$1" \
        | sed 's/。/。\n/g; s/\([.;]\) /\1\n/g' \
        | awk -v filing="$FILING_RE" -v defer="$DEFER_RE" -v impl="$IMPL_RE" -v work="$WORK_RE" "$DEFER_AWK"
}

# D1/D2 oracle self-test: paired cases pinning both directions. The reject rows
# double as the mutation probe — if the oracle were loosened to accept
# everything, every "reject" row would fail here.
group_defer_oracle_paired_cases() {
    local failures=0 name want text got
    while IFS='|' read -r name want text; do
        [ -z "$name" ] && continue
        case "$name" in \#*) continue ;; esac
        got="$(defer_verdict "$text")"
        case "$got" in violation*) got="reject" ;; ok) got="accept" ;; esac
        if [ "$got" = "$want" ]; then
            pass "D3/$name: oracle returns $want"
        else
            fail "D3/$name: oracle returned $got, want $want" "text=$text"
            failures=$((failures + 1))
        fi
    done <<'TABLE'
accept-impl-defers-en|accept|Invoke `/issue-create` immediately. Implementation will require a separate session.
accept-impl-defers-ja|accept|起票は今すぐ `/issue-create` で行う。別セッションになるのは実装だけである。
accept-file-now-then-work-later|accept|File the issue now. Address it in a separate session via /workflow-init.
accept-no-filing-verb|accept|Mid-workflow findings are worked on in a separate session.
accept-filing-without-defer|accept|Invoke `/issue-create` immediately from the linked worktree.
reject-file-in-separate-session|reject|Invoke `/issue-create` for it in a separate session once this one lands.
reject-file-the-issue-later|reject|File the issue in the next session.
reject-filing-later|reject|Filing can happen later.
reject-ja-kian-betsu|reject|起票は別セッションで行う。
reject-ambiguous-bare-defer|reject|It will require a separate session.
reject-ambiguous-this-later|reject|This has to wait until later.
accept-impl-named-in-same-sentence|accept|Implementing the fix requires a separate session, so only the issue is opened now.
accept-work-verb-named|accept|Resolve the finding in a separate session via /workflow-init.
TABLE
    return $failures
}

group_mid_workflow_no_defer_wording() {
    [ -f "$MWF_MD" ] || { fail "D1: rules/mid-workflow-findings.md missing"; return; }
    local verdict
    verdict="$(defer_verdict "$(cat "$MWF_MD")")"
    if [ "$verdict" = "ok" ]; then
        pass "D1: rules/mid-workflow-findings.md defers implementation only, never the filing itself"
    else
        fail "D1: a sentence defers the filing itself" "$verdict"
    fi
}

group_ic3_no_defer_wording() {
    [ -f "$IC_MD" ] || { fail "D2: issue-create/SKILL.md missing"; return; }
    local block verdict
    if ! block="$(extract_section_containing "$IC_MD" 'IC-3.')"; then
        fail "D2: no IC-3 step found in issue-create/SKILL.md"
        return
    fi
    verdict="$(defer_verdict "$block")"
    if [ "$verdict" = "ok" ]; then
        pass "D2: the IC-3 notice defers implementation only, never the filing itself"
    else
        fail "D2: IC-3 notice defers the filing itself" "$verdict"
    fi
}

group_shared_no_defer_wording() {
    [ -f "$SHARED_MD" ] || { fail "D4: $SHARED_REL missing"; return; }
    local verdict
    verdict="$(defer_verdict "$(cat "$SHARED_MD")")"
    if [ "$verdict" = "ok" ]; then
        pass "D4: $SHARED_REL (NP-8) defers implementation only, never the filing itself"
    else
        fail "D4: shared protocol defers the filing itself" "$verdict"
    fi
}

# ===========================================================================
# Group F (#688) — the cheap prefilter (NP-4) and the one-line notice (NP-5)
# ===========================================================================
# All-`- (none)` notes must cost nothing (no CLI, no /issue-create); real notes get a one-line
# notice BEFORE filing. Runtime half: feature-530-notes-promotion-triage-flow/promotion-loop.sh L3.

# Line number of the first line matching an ERE, or empty.
line_of() { grep -nE "$2" "$1" 2>/dev/null | head -1 | cut -d: -f1; }

group_prefilter_documented() {
    [ -f "$SHARED_MD" ] || { fail "F1: $SHARED_REL missing"; return; }
    local block missing="" s
    if ! block="$(extract_section_containing "$SHARED_MD" '(none)')"; then
        fail "F1: $SHARED_REL never mentions the '- (none)' placeholder, so no prefilter is specified"
        return
    fi
    for s in BugsFound RelatedTasks NextTasks; do
        printf '%s\n' "$block" | grep -qF "$s" || missing="$missing $s"
    done
    # The point of the prefilter is that nothing downstream runs.
    printf '%s\n' "$block" | grep -qiE 'skip|stop|do not|なにも|何も|終了' \
        || missing="$missing skip-directive"
    printf '%s\n' "$block" | grep -qiE '/issue-create|worktree-notes-triage|CLI|コマンド' \
        || missing="$missing names-what-is-avoided"
    if [ -z "$missing" ]; then
        pass "F1: NP-4 documents the all-'- (none)' fast path across the three triage sections, skipping the downstream call"
    else
        fail "F1: prefilter under-specified" "missing:$missing"
    fi
}

group_notice_precedes_filing() {
    [ -f "$SHARED_MD" ] || { fail "F2: $SHARED_REL missing"; return; }
    local notice_ln file_ln missing=""
    notice_ln="$(line_of "$SHARED_MD" '(one[- ]line|1行|一行)')"
    file_ln="$(line_of "$SHARED_MD" '/issue-create')"
    [ -n "$notice_ln" ] || missing="$missing no-one-line-notice"
    [ -n "$file_ln" ] || missing="$missing no-issue-create-step"
    if [ -n "$notice_ln" ] && [ -n "$file_ln" ] && [ "$notice_ln" -gt "$file_ln" ]; then
        missing="$missing notice-after-filing(notice=$notice_ln,file=$file_ln)"
    fi
    if [ -z "$missing" ]; then
        pass "F2: NP-5 requires a one-line notice, stated before the /issue-create step (line $notice_ln < $file_ln)"
    else
        fail "F2: notice ordering/existence wrong" "missing:$missing"
    fi
}

group_notice_states_count_and_reason() {
    [ -f "$SHARED_MD" ] || { fail "F3: $SHARED_REL missing"; return; }
    local block missing=""
    if ! block="$(extract_section_containing "$SHARED_MD" 'one-line')"; then
        if ! block="$(extract_section_containing "$SHARED_MD" '1行')"; then
            fail "F3: no one-line notice step found in $SHARED_REL"
            return
        fi
    fi
    # "3 findings will be filed as issues now" — a count and a reason, not a
    # bare announcement.
    printf '%s\n' "$block" | grep -qiE 'count|number|件|entries|N ' || missing="$missing count"
    printf '%s\n' "$block" | grep -qiE 'why|reason|because|explain|理由|説明' || missing="$missing reason"
    if [ -z "$missing" ]; then
        pass "F3: the NP-5 notice must carry the entry count and the reason for filing"
    else
        fail "F3: notice content under-specified" "missing:$missing"
    fi
}

# The callsites must not carry their own copy of the loop: a second copy is a
# second place for the prefilter to be forgotten (CPR-SSOT).
group_callsites_delegate_the_loop() {
    local entry rel label path block
    for entry in "skills/worktree-end/SKILL.md|WE-11|### WE-11" \
                 "skills/session-close/SKILL.md|SC-8|SC-8" \
                 "skills/issue-close-finalize/SKILL.md|ICF|notes-promotion"; do
        rel="$(printf '%s' "$entry" | cut -d'|' -f1)"
        label="$(printf '%s' "$entry" | cut -d'|' -f2)"
        path="$SCRIPT_CHECKOUT_ROOT/$rel"
        if [ ! -f "$path" ]; then
            fail "F4/$label: $rel missing"
            continue
        fi
        if ! block="$(extract_section_containing "$path" "$(printf '%s' "$entry" | cut -d'|' -f3)")"; then
            fail "F4/$label: no anchor block found in $rel"
            continue
        fi
        if printf '%s\n' "$block" | grep -qF '/issue-create' \
           && ! printf '%s\n' "$block" | grep -qF '(none)'; then
            fail "F4/$label: the block drives /issue-create itself without the '- (none)' prefilter" \
                 "$(printf '%s\n' "$block" | grep -nF '/issue-create' | head -2)"
        else
            pass "F4/$label: the callsite delegates the filing loop instead of re-implementing it unfiltered"
        fi
    done
}

# ===========================================================================
# Group E — issue-create points at the real SSOT, and names its worktree
#           exceptions
# ===========================================================================
group_ic_no_phantom_claude_md_heading() {
    [ -f "$IC_MD" ] || { fail "E1: issue-create/SKILL.md missing"; return; }
    local hits
    # NOTE: `-i` combined with `-F` aborts on GNU grep 3.0 under MSYS2; the
    # heading's capitalization is fixed, so a case-sensitive match is enough.
    hits="$(grep -n 'Mid-workflow finding capture' "$IC_MD" || true)"
    if [ -z "$hits" ]; then
        pass "E1: issue-create/SKILL.md no longer cites the non-existent CLAUDE.md heading"
    else
        fail "E1: phantom '## Mid-workflow finding capture' reference remains" "$hits"
    fi
}

group_ic_points_at_rules_file() {
    [ -f "$IC_MD" ] || { fail "E2: issue-create/SKILL.md missing"; return; }
    if grep -qF 'rules/mid-workflow-findings.md' "$IC_MD"; then
        pass "E2: issue-create/SKILL.md points at rules/mid-workflow-findings.md"
    else
        fail "E2: issue-create/SKILL.md does not reference rules/mid-workflow-findings.md"
    fi
}

group_ic_worktree_requirement_exceptions() {
    [ -f "$IC_MD" ] || { fail "E3: issue-create/SKILL.md missing"; return; }
    local line missing=""
    line="$(grep -n 'Must be invoked from a linked worktree' "$IC_MD" | head -1)"
    if [ -z "$line" ]; then
        fail "E3: no 'Must be invoked from a linked worktree' line in issue-create/SKILL.md"
        return
    fi
    # The exception clause may wrap onto the following lines; scan the sentence
    # plus a small window after it.
    local start window
    start="${line%%:*}"
    window="$(awk -v s="$start" 'NR >= s && NR <= s + 4' "$IC_MD")"
    printf '%s\n' "$window" | grep -qE 'session-close|SC-8' || missing="$missing session-close/SC-8"
    printf '%s\n' "$window" | grep -qF 'issue-close-finalize' || missing="$missing issue-close-finalize"
    if [ -z "$missing" ]; then
        pass "E3: worktree-requirement line names session-close/SC-8 and issue-close-finalize as exceptions"
    else
        fail "E3: worktree-requirement exceptions incomplete" "missing:$missing window='$window'"
    fi
}

case_begin "shared-protocol-states-its-contract" "skills/_shared/notes-promotion.md"
group_shared_protocol_exists
group_shared_three_execution_points
group_shared_skip_conditions
group_shared_delegates_to_resolve
group_shared_manual_reminders_read_aloud
case_end
case_begin "callsites-reference-the-shared-protocol" "skills/session-close/SKILL.md"
group_callsites_reference_shared
case_end
case_begin "we11-asks-no-question" "skills/worktree-end/SKILL.md"
group_we11_no_askuserquestion
case_end
case_begin "defer-oracle-and-mid-workflow-findings-wording" "rules/mid-workflow-findings.md"
group_defer_oracle_paired_cases
group_mid_workflow_no_defer_wording
case_end
case_begin "ic3-notice-defers-implementation-only" "skills/issue-create/SKILL.md"
group_ic3_no_defer_wording
case_end
case_begin "shared-protocol-wording-prefilter-and-notice" "skills/_shared/notes-promotion.md"
group_shared_no_defer_wording
group_prefilter_documented
group_notice_precedes_filing
group_notice_states_count_and_reason
case_end
case_begin "callsites-delegate-the-filing-loop" "skills/issue-close-finalize/SKILL.md"
group_callsites_delegate_the_loop
case_end
case_begin "issue-create-points-at-the-real-ssot" "skills/issue-create/SKILL.md"
group_ic_no_phantom_claude_md_heading
group_ic_points_at_rules_file
group_ic_worktree_requirement_exceptions
case_end

# #3198 Steps J/K: NP-6a consults the PM before the final list. CLI order: protocol-order.sh;
# the consult CLI: tests/bin/feature-3198-consult.js. TL3 gap (skill-orchestration): a live
# session waiting for the PM reply and showing the excluded titles before the final-list dialog.
has() { if printf '%s' "$2" | grep -qE -- "$3"; then pass "$1"; else fail "$1" "no /$3/ in: $(printf '%s' "$2" | head -c 400)"; fi; }
hasnt() { if printf '%s' "$2" | grep -qE -- "$3"; then fail "$1" "unexpected /$3/ in: $(printf '%s' "$2" | head -c 400)"; else pass "$1"; fi; }
# para <file> <regex> — the first line matching regex (one NP paragraph or bullet is one line).
para() { grep -m1 -E -- "$2" "$1" || true; }

case_begin "np6a-sits-between-np6-and-np7-and-points-at-the-consult-cli" "skills/_shared/notes-promotion.md"
P="$(para "$SHARED_MD" 'NP-6a')"
has "NP-6a paragraph exists" "$P" 'NP-6a'
n6="$(line_of "$SHARED_MD" 'NP-6\.\*\*')"; n6a="$(line_of "$SHARED_MD" 'NP-6a')"; n7="$(line_of "$SHARED_MD" 'NP-7\.\*\*')"
if [ -n "$n6a" ] && [ -n "$n6" ] && [ -n "$n7" ] && [ "$n6" -lt "$n6a" ] && [ "$n6a" -lt "$n7" ]; then pass "NP-6a is after NP-6 and before NP-7"; else fail "NP-6a is after NP-6 and before NP-7" "NP-6=$n6 NP-6a=$n6a NP-7=$n7"; fi
has "NP-6a runs consult prepare" "$P" 'T consult prepare'
has "NP-6a runs consult resolve" "$P" 'T consult resolve'
has "NP-6a: the self judgment is written" "$P" 'SELF_FILE|self'
has "NP-6a prints the excluded titles" "$P" 'excluded'
has "NP-6a prints the count with reasonLine" "$P" 'reasonLine'
has "NP-6a disposes the excluded entries as discard" "$P" 'dispose.*discard'
hasnt "NP-6a hard-codes no wait length" "$P" '[0-9]+ ?(s|sec|seconds|秒)\b|300'
case_end

case_begin "np7-bullets-route-the-final-list-through-the-consult-dialog" "skills/_shared/notes-promotion.md"
AUTO="$(para "$SHARED_MD" '^- `autoHigh`')"
FINAL="$(para "$SHARED_MD" '^- `finalList`')"
has "autoHigh: a G0 defer goes to consult dialog --add-single" "$AUTO" '--add-single'
has "finalList: the dialog comes from T consult dialog" "$FINAL" 'T consult dialog'
has "finalList: each chosen option runs /issue-create with its issueCreateArgs" "$FINAL" 'issueCreateArgs'
hasnt "finalList: the layout is not restated (SSOT is the consult CLI)" "$FINAL" 'groups of 4'
has "an unselected bundle prints every member as [declined]" "$(grep -E '\[declined\]' "$SHARED_MD" || true)" '[Bb]undle|every (member|entry|constituent)'
has "NP-8 and NP-10 apply to every member of a bundle" "$(grep -E 'NP-8' "$SHARED_MD" | grep -E 'NP-10' || true)" 'NP-8.*NP-10|NP-10.*NP-8'
case_end

case_begin "callers-of-the-protocol-stay-unchanged" "skills/_shared/notes-promotion.md"
for c in worktree-end session-close issue-close-finalize; do
  f="$SCRIPT_CHECKOUT_ROOT/skills/$c/SKILL.md"
  if [ -f "$f" ] && ! grep -qE 'consult|NP-6a' "$f"; then pass "$c restates no consult step"; else fail "$c restates no consult step" "$f"; fi
done
case_end

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL"
exit $((FAIL > 0 ? 1 : 0))
