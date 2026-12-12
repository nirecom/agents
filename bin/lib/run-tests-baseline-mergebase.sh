# shellcheck shell=bash
# bin/lib/run-tests-baseline-mergebase.sh — the merge base of bin/run-tests-baseline (#3088). Source-only.
# rtb_mb_resolve runs once before the branch stage and never dies: its MB_KEY_BASE keys the carried
# classification and the record's --base. rtb_mb_require is the stage-3 gate, called only when the
# branch left work for the base: die 4 / die 5 (the CLI's die and rtb_exit5_no_commit_steps), B2, sweep.

MB_OUT="" MB_RC=0 MB_ERR="" MB_BASE="" MB_STATE="" MB_KEY_BASE=""

# rtb_mb_resolve — MB_OUT / MB_RC / MB_ERR / MB_BASE / MB_STATE from resolve-merge-base (read-only, no
# fetch); MB_KEY_BASE = the base commit when the state is RECORDED|RESOLVED, rc 0 and it is a local commit.
rtb_mb_resolve() {
    local err_file
    MB_KEY_BASE=""
    err_file="$(mktemp)"
    MB_OUT="$(bash "$RTB_RESOLVE" -C "$ROOT" --session "$SID" --format kv --no-fetch 2>"$err_file")"
    MB_RC=$?
    MB_ERR="$(cat "$err_file" 2>/dev/null)"
    rm -f "$err_file"
    MB_BASE="$(printf '%s\n' "$MB_OUT" | sed -n 's/^base=//p' | head -n 1)"
    MB_STATE="$(printf '%s\n' "$MB_OUT" | sed -n 's/^state=//p' | head -n 1)"
    case "$MB_STATE" in RECORDED|RESOLVED) ;; *) return 0 ;; esac
    [[ "$MB_RC" -eq 0 ]] || return 0
    # shellcheck disable=SC2034  # MB_KEY_BASE is read by the CLI and rtb_carry_apply
    MB_KEY_BASE="$(git -C "$ROOT" rev-parse --verify --quiet "$MB_BASE^{commit}" 2>/dev/null)" || MB_KEY_BASE=""
    return 0
}

# rtb_mb_require — B2 from rtb_mb_resolve's result; short of trustworthy goes to the user (die 4 / 5).
rtb_mb_require() {
    case "$MB_STATE" in
        RECORDED|RESOLVED) ;;
        *)
            [[ -z "$MB_ERR" ]] || printf '%s\n' "$MB_ERR" >&2
            die 4 "merge base is ${MB_STATE:-UNRESOLVED} (resolve-merge-base exit $MB_RC); confirm the base (see /run-tests RNT-1) before classifying" ;;
    esac
    [[ "$MB_RC" -eq 0 ]] || die 4 "resolve-merge-base exited $MB_RC"
    B2="$(git -C "$ROOT" rev-parse --verify --quiet "$MB_BASE^{commit}")" || die 4 "merge base $MB_BASE is not a local commit"
    # Decided before the ledger: a cached verdict for such a base would be just as unusable.
    if rtb_base_predates_root_names "$ROOT" "$B2"; then
        rtb_exit5_no_commit_steps
        die 5 "no baseline, rebase needed: merge base $B2 predates the root names this checkout's tests run under"
    fi
    rtb_wt_sweep_stale "$ROOT"
}
