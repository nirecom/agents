#!/usr/bin/env bash
# Table 1 and the ledger stage of bin/run-tests-baseline (#2956 S6/S8). Source-only, after the
# ledger, compare, rename and worktree libs. Works on the caller's TESTS, CLS, DET, NEWC, NEWH,
# BR_RES, BR_END, BR_NOREC, BR_DECOY, BR_TIMEOUT, RUN_REL, RUN_OLD, RERUN, B2, ROOT, LOGDIR and TMP_BASE. Also
# needs the timeout lib. The class/detail table is owned by
# docs/architecture/claude-code/test-result-contract.md.

# rtb_cls_branch_res <i> — the branch result dir of test <i> (an empty dir when there is none).
rtb_cls_branch_res() {
    local d="${BR_RES[$1]:-}"
    if [[ -z "$d" ]]; then
        d="$TMP_BASE/empty-$$.res"
        mkdir -p "$d" 2>/dev/null
    fi
    printf '%s' "$d"
}

# rtb_cls_new_lines <i> — announces $LOGDIR/<i>.new-lines.tsv, where the comparer wrote every new line.
rtb_cls_new_lines() {
    local i="$1" f="$LOGDIR/$1.new-lines.tsv"
    [[ "${NEWC[i]:-0}" -gt 0 ]] 2>/dev/null || return 0
    printf 'run-tests-baseline: new failure lines: %s %s (%s)\n' "${TESTS[$i]}" "$f" "${NEWC[i]}" >&2
}

# rtb_cls_table1 <i> <base-wt> <base-res> <old-or-empty> <base-detail> — classifies a base failure
# against the branch lines: CLS/DET/NEWC/NEWH. <base-detail> is the detail a `same` result keeps.
# shellcheck disable=SC2034  # CLS/DET/NEWC/NEWH are the caller's arrays
rtb_cls_table1() {
    local i="$1" wt="$2" base_res="$3" old="$4" d="$5" rel="${TESTS[$1]}" rc=0
    local -a old_arg=()
    [[ -z "$old" ]] || old_arg=("$old")
    NEWC[i]=0 NEWH[i]="[]"
    # A branch run that left no records (BR_NOREC, BR_TIMEOUT) proves nothing either way (fail-closed).
    if [[ "${BR_NOREC[i]:-}" == 1 || "${BR_TIMEOUT[i]:-}" == 1 ]]; then
        CLS[i]="new-case-failure-on-branch"; DET[i]="case-records-missing-on-branch"; return 0
    fi
    # The base failed too: a branch run cut short by a decoy hit mirrors root-decoy-hit-at-base,
    # but only for a test proven unchanged (fail-closed).
    if [[ "${BR_DECOY[i]:-}" == 1 ]]; then
        rtb_test_changed "$B2" "$rel" "${old_arg[@]}" || rc=$?
        if [[ "$rc" -eq 1 ]]; then
            CLS[i]="undetermined"; DET[i]="root-decoy-hit-on-branch"
        else
            CLS[i]="new-case-failure-on-branch"; DET[i]="case-records-missing-on-branch"
        fi
        return 0
    fi
    mkdir -p "$LOGDIR" 2>/dev/null
    rm -f "$LOGDIR/$i.new-lines.tsv"
    if ! RTB_CMP_LINES_OUT="$LOGDIR/$i.new-lines.tsv" rtb_compare "$B2" "$wt" "$base_res" "$(rtb_cls_branch_res "$i")" "$rel" "${BR_END[i]:-normal}"; then
        CLS[i]="undetermined"; DET[i]="compare-failed"; return 0
    fi
    NEWC[i]="$RTB_CMP_NEW_COUNT" NEWH[i]="$RTB_CMP_NEW_HEAD"
    rtb_cls_new_lines "$i"
    # git unable to tell counts as changed (fail-closed: no proof from an unknown test file).
    rtb_test_changed "$B2" "$rel" "${old_arg[@]}" || rc=$?
    if [[ "$rc" -ne 1 ]]; then
        CLS[i]="file-verdict-preexisting"; DET[i]="test-file-changed"; return 0
    fi
    case "$RTB_CMP_VERDICT" in
        same) CLS[i]="preexisting"; DET[i]="$d" ;;
        no-records) CLS[i]="file-verdict-preexisting"; DET[i]="no-case-records" ;;
        branch-missing) CLS[i]="new-case-failure-on-branch"; DET[i]="case-records-missing-on-branch" ;;
        base-missing) CLS[i]="new-case-failure-on-branch"; DET[i]="case-records-missing-at-base" ;;
        new) CLS[i]="new-case-failure-on-branch"; DET[i]="$d-new-lines" ;;
        *) CLS[i]="undetermined"; DET[i]="compare-failed" ;;
    esac
    return 0
}

# rtb_cls_from_row <i> <fp> <base-detail> [<old>] — table 1 against a ledger row file; 1 = no row file.
rtb_cls_from_row() {
    local i="$1" dir="$TMP_BASE/row-$$-$1.res"
    rtb_ledger_lines_load "$2" "$dir" "$TMP_BASE" || return 1
    rtb_cls_table1 "$i" "$ROOT" "$dir" "${4:-}" "$3"
    rm -rf "$dir"
    return 0
}

# rtb_cls_append_via <i> <old> — `-via-rename:<old>` on DET; a branch timeout set against a base
# timeout keeps the bare timeout-at-base (its disposition matches exactly) and tells the rename on stderr.
rtb_cls_append_via() {
    [[ -n "${2:-}" ]] || return 0
    if [[ "${BR_TIMEOUT[$1]:-}" == 1 && "${DET[$1]:-}" == "timeout-at-base" ]]; then
        printf 'run-tests-baseline: rename: %s ran at base as %s\n' "${TESTS[$1]}" "$2" >&2
        return 0
    fi
    DET[$1]="${DET[$1]:-}-via-rename:$2"
}

# rtb_cls_base_timeout <i> <run> <applied> <requested> <derived> — a base timeout: recorded as
# und:timeout-at-base-after-<effective requested>s when recordable, else settled by
# rtb_timeout_settle_into (exceeds-budget or budget-exhausted, the latter a re-run request).
# shellcheck disable=SC2034
rtb_cls_base_timeout() {
    local cap
    CLS[$1]="undetermined"
    rtb_timeout_lang_cap_into "$2"; cap="$RTB_TIMEOUT_LANG_CAP_OUT"
    if rtb_timeout_recordable "$3" "$4" "$5" "$cap"; then
        rtb_timeout_effective_into "$4" "$cap"
        DET[$1]="timeout-at-base"
        rtb_ledger_append "$B2" "$2" "und:timeout-at-base-after-${RAC_EFFECTIVE_TIMEOUT:-$4}s"
    else
        rtb_timeout_settle_into "$1" 0
        DET[$1]="$RTB_TIMEOUT_SETTLE_OUT"
        rtb_timeout_settle_note "${TESTS[$1]}" "$4" "$5" ""
    fi
}

# rtb_cls_base_fail <i> <run> <old-or-empty> — a failure the base run just showed: table 1, then the
# ledger row (keyed on the path the base ran, fail or fail-guard-only) with the fp of its row file.
rtb_cls_base_fail() {
    local i="$1" run="$2" res="$LOGDIR/$RTB_EXEC_SEQ.res" fp kind=fail
    rtb_cls_table1 "$i" "$WT" "$res" "$3" "fails-at-base-exit-$RTB_EXEC_RC"
    fp="$(rtb_ledger_lines_store "$res" "$ROOT" "$WT" "$TMP_BASE")"
    # A decoy-flagged FAIL gets here only by layer 3's guard-only reading, so its row is read under layer 3 only.
    [[ "${RTB_EXEC_DECOY:-}" != 1 ]] || kind=fail-guard-only
    rtb_ledger_append "$B2" "$run" "$kind" "$fp"
}

# rtb_cls_base_pass <i> <detail> — the base passes. A branch run that left no records (unrunnable:
# BR_NOREC, decoy hit: BR_DECOY) has nothing to set the base against: records missing on the branch,
# pending even for a decoy hit (it is auto only against a base fail).
# shellcheck disable=SC2034
rtb_cls_base_pass() {
    if [[ "${BR_NOREC[$1]:-}" == 1 || "${BR_DECOY[$1]:-}" == 1 ]]; then
        CLS[$1]="new-case-failure-on-branch"; DET[$1]="case-records-missing-on-branch"
    else
        CLS[$1]="broken"; DET[$1]="$2"
    fi
}

# rtb_cls_inherit <i> — preexisting-inherited when an ancestor base's row file shows no new line
# and the test is unchanged; 1 when no candidate qualifies (the base runs).
# shellcheck disable=SC2034
rtb_cls_inherit() {
    local i="$1" t="${RUN_REL[$1]:-}" d b1 fp
    [[ -n "$t" ]] || return 1
    d="$(rtb_test_data_dir "$t")"
    while IFS=$'\t' read -r b1 fp; do
        [[ -n "$b1" && "$b1" != "$B2" ]] || continue
        ! rtb_ledger_lines_fresh "$fp" || continue
        git -C "$ROOT" cat-file -e "$b1^{commit}" 2>/dev/null || continue
        git -C "$ROOT" merge-base --is-ancestor "$b1" "$B2" 2>/dev/null || continue
        git --literal-pathspecs -C "$ROOT" diff --quiet "$b1" "$B2" -- "$t" "$d/" 2>/dev/null || continue
        rtb_cls_from_row "$i" "$fp" "inherited-from-$b1" "${RUN_OLD[i]:-}" || continue
        if [[ "${CLS[i]}" == "preexisting" ]]; then
            CLS[i]="preexisting-inherited"
            rtb_cls_append_via "$i" "${RUN_OLD[i]:-}"
            return 0
        fi
        # New lines against the older base: B2 may have fixed them, so B2 itself is run.
        unset 'CLS[i]' 'DET[i]'
        NEWC[i]=0 NEWH[i]="[]"
        return 1
    done < <(rtb_ledger_lookup_inheritable_fp "$t")
    return 1
}

# rtb_cls_ledger_stage — stage 4: (a) the same base, then (b) inheritance; the rest go to RERUN.
# Rows are keyed on the path the base runs (RUN_REL: the test, else its rename source; RUN_OLD
# the latter), resolved here once for the base loop too. A fail hit counts only with a readable,
# verified row file, a timeout row only when its N >= REQUESTED_TEST_TIMEOUT; else the base re-runs.
# shellcheck disable=SC2034
rtb_cls_ledger_stage() {
    local i run same res fp n explicit=""
    [[ "${PTT_EXPLICIT:-0}" != 1 ]] || explicit="${PER_TEST_TIMEOUT:-}"
    for i in "${!TESTS[@]}"; do
        [[ -z "${CLS[i]:-}" ]] || continue
        rtb_rename_base_path_into "$ROOT" "$B2" "${TESTS[$i]}"
        RUN_REL[i]="$RTB_BASE_REL_OUT" RUN_OLD[i]="$RTB_BASE_OLD_OUT"
        run="${RUN_REL[i]}"
        [[ -n "$run" ]] || { RERUN+=("$i"); continue; }
        same="$(rtb_ledger_lookup_same_base "$B2" "$run")"
        res="${same%%$'\t'*}" fp="-"
        [[ "$same" != *$'\t'* ]] || fp="${same#*$'\t'}"
        case "$res" in
            fail)
                if [[ "$fp" != "-" ]] && ! rtb_ledger_lines_fresh "$fp" \
                    && rtb_cls_from_row "$i" "$fp" "ledger-same-base" "${RUN_OLD[i]}"; then
                    rtb_cls_append_via "$i" "${RUN_OLD[i]}"; continue
                fi
                RERUN+=("$i"); continue ;;
            pass) rtb_cls_base_pass "$i" "ledger-same-base"; rtb_cls_append_via "$i" "${RUN_OLD[i]}"; continue ;;
            und:timeout-at-base-after-*)
                n="${res#und:timeout-at-base-after-}"
                rtb_timeout_num_into "${n%s}" "" ""
                n="$RTB_TIMEOUT_NUM_OUT"
                rtb_timeout_requested_into "${RTB_TIMEOUT_LEDGER[$i]:-}" "$explicit"
                rtb_timeout_lang_cap_into "$run"
                rtb_timeout_effective_into "$RTB_TIMEOUT_REQUESTED_OUT" "$RTB_TIMEOUT_LANG_CAP_OUT"
                if [[ -z "$n" || "$n" -lt "${RAC_EFFECTIVE_TIMEOUT:-$RTB_TIMEOUT_REQUESTED_OUT}" ]]; then
                    RERUN+=("$i"); continue
                fi
                CLS[i]="undetermined"; DET[i]="timeout-at-base"; rtb_cls_append_via "$i" "${RUN_OLD[i]}"; continue ;;
            und:*) CLS[i]="undetermined"; DET[i]="${res#und:}"; rtb_cls_append_via "$i" "${RUN_OLD[i]}"; continue ;;
        esac
        # Inheritance yields preexisting only against branch records, which a branch timeout lacks.
        [[ "${BR_TIMEOUT[i]:-}" == 1 ]] || ! rtb_cls_inherit "$i" || continue
        RERUN+=("$i")
    done
}
