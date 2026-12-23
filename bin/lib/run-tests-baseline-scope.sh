# shellcheck shell=bash
# bin/lib/run-tests-baseline-scope.sh — the diff scope of each row the disposition routes by it (#3093 S6).
# Source-only. bin/workflow/test-diff-scope gives each row its scope at the merge base; a CLI that fails,
# times out or prints no row for a path leaves that row undeterminable.

RTB_SCOPE_PER_PATH_SEC=30
_RUN_TESTS_BASELINE_SCOPE_SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

# rtb_scope_routed <i> — row i is routed by scope: a no-case-records or test-file-changed file verdict, or
# an exceeds-budget or re-run row (the user may accept it), or an undetermined row whose base was not observed.
rtb_scope_routed() {
    case "${CLS[$1]:-}:${DET[$1]%%-via-rename:*}" in
        file-verdict-preexisting:no-case-records|file-verdict-preexisting:test-file-changed) return 0 ;;
        undetermined:exceeds-budget) return 0 ;;
        undetermined:budget-exhausted|undetermined:worktree-create-failed|undetermined:exec-setup-failed) return 0 ;;
        undetermined:state-*-at-base) return 0 ;;
        undetermined:*) rtb_live_obs_into "${TESTS[$1]}"; [[ "$RTB_LIVE_OBS_OUT" == not-observed ]] ;;
        *) return 1 ;;
    esac
}

# rtb_scope_stage — fills SCOPE / SDIG / SREASON for each routed row not carried from the previous run.
# shellcheck disable=SC2034  # SDIG/SREASON are the CLI's arrays
rtb_scope_stage() {
    local i p s d r list out rc
    local -a idx=()
    local -A at=()
    for i in "${!TESTS[@]}"; do
        [[ -z "${RTB_CARRY[i]:-}" ]] || continue
        rtb_scope_routed "$i" || continue
        idx+=("$i")
        at["${TESTS[$i]}"]="$i"
        SCOPE[i]="undeterminable" SDIG[i]="-" SREASON[i]="test-diff-scope printed no row"
    done
    [[ "${#idx[@]}" -gt 0 ]] || return 0
    if [[ -z "${MB_KEY_BASE:-}" ]]; then
        for i in "${idx[@]}"; do SREASON[i]="merge base unresolved"; done
        return 0
    fi
    list="$TMP_BASE/scope-paths-$$"
    for i in "${idx[@]}"; do printf '%s\n' "${TESTS[$i]}"; done >"$list" || return 0
    out="$(bash "$_RUN_TESTS_BASELINE_SCOPE_SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" $((RTB_SCOPE_PER_PATH_SEC * ${#idx[@]} + 30)) \
        "$_RUN_TESTS_BASELINE_SCOPE_SCRIPT_CHECKOUT_ROOT/bin/workflow/test-diff-scope" --repo "$ROOT" --base "$MB_KEY_BASE" \
        --paths-file "$(rtb_wt_native "$list")")"
    rc=$?
    rm -f "$list"
    if [[ "$rc" -ne 0 ]]; then
        printf 'run-tests-baseline: test-diff-scope exited %s; its rows are undeterminable\n' "$rc" >&2
        for i in "${idx[@]}"; do SREASON[i]="test-diff-scope exit $rc"; done
        return 0
    fi
    while IFS=$'\t' read -r p s d r; do
        [[ -n "$p" && -n "$d" ]] || continue
        i="${at[$p]:-}"
        [[ -n "$i" ]] || continue
        case "$s" in outside|inside|undeterminable) SCOPE[i]="$s" SDIG[i]="$d" SREASON[i]="$r" ;; esac
    done <<<"$out"
    return 0
}
