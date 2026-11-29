# shellcheck shell=bash
# bin/lib/run-tests-baseline-live.sh — the decide canary of bin/run-tests-baseline (#3071). Source-only.
# Switch RUN_TESTS_BASELINE_DECIDE_LIVE: unset / on = RTB_LIVE_LAYERS_DEFAULT, off = none, old=<n>[,<n>] = the
# default minus those layers (layer 1 old takes 2-4 with it), anything else = none with a warning.
# Layers: 1 parser, 2 groups i and iii, 3 group ii, 4 group iv. The old path always runs and writes ledger and cache;
# a live batch (one node per stage, RTB_LIVE_BATCH_CAP) overrides CLS / DET only where an active layer's decide
# reading differs, keeping the old one in ORACLE_* for the shadow. A failed batch prints one line and falls back
# (a failed base batch also restores the base loop's guard-only readings to the old one).

RTB_LIVE_LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RTB_LIVE_JS="$RTB_LIVE_LIB_DIR/run-tests-baseline-live.js"
: "${RTB_LIVE_LAYERS_DEFAULT=1,2,3,4}"
RTB_LIVE_KEY="" RTB_LIVE_ON="" RTB_LIVE_FAILED_ALL=0 RTB_LIVE_FAILED_BASE=0 RTB_LIVE_FELL_BACK=0 RTB_LIVE_OBS_OUT=""
RTB_LIVE_LAST_REL="" RTB_LIVE_LAST_RES="" RTB_LIVE_LAST_EXC=0
# shellcheck disable=SC2034  # ORACLE_* and RTB_LIVE_BR_OLD_* are read by the shadow (_rtb_decide_shadow_prepare)
declare -ga ORACLE_CLS=() ORACLE_DET=() ORACLE_NEWC=() ORACLE_NEWH=() RTB_LIVE_BR_WORD=() RTB_LIVE_BR_EXC=() RTB_LIVE_BR_RESDIR=()
declare -ga RTB_LIVE_BR_OLD_WORD=() RTB_LIVE_BR_OLD_CLS=() RTB_LIVE_BR_OLD_DET=()
declare -gA RTB_LIVE_OBS=() RTB_LIVE_ROW=() RTB_LIVE_NP_DIR=()

# _rtb_live_parse — RTB_LIVE_ON = ",<n>,...," of the layers the switch turns on. Cached on the switch and the
# default (no subshell anywhere), so a warning prints once per value.
_rtb_live_parse() {
    local sw="${RUN_TESTS_BASELINE_DECIDE_LIVE:-}" d="${RTB_LIVE_LAYERS_DEFAULT:-}" key n old="" on=""
    key="${RUN_TESTS_BASELINE_DECIDE_LIVE+set}:$sw|$d"
    [[ "$key" == "$RTB_LIVE_KEY" ]] && return 0
    RTB_LIVE_KEY="$key"
    case "$sw" in
        ''|on) ;;
        off) d="" ;;
        *)
            if [[ "$sw" =~ ^old=[1-4](,[1-4])*$ ]]; then
                old=",${sw#old=},"
                if [[ "$old" == *,1,* ]]; then
                    printf 'run-tests-baseline: RUN_TESTS_BASELINE_DECIDE_LIVE=%s: layer 1 (parser) is old, so layers 2-4 are old too\n' "$sw" >&2
                    d=""
                fi
            else
                printf 'run-tests-baseline: RUN_TESTS_BASELINE_DECIDE_LIVE=%s is not on, off or old=<1-4>[,<1-4>]: every layer old\n' "$sw" >&2
                d=""
            fi ;;
    esac
    for n in 1 2 3 4; do
        [[ ",$d," == *",$n,"* && "$old" != *",$n,"* ]] && on+="$n,"
    done
    [[ "$on" == 1,* ]] || on=""
    RTB_LIVE_ON="${on:+,$on}"
}

# rtb_live_layer_on <n> — 0 when layer <n> is live (the switch, then a failed batch's fallback).
rtb_live_layer_on() {
    _rtb_live_parse
    [[ "$RTB_LIVE_ON" == *",$1,"* && "$RTB_LIVE_FAILED_ALL" != 1 ]] || return 1
    [[ "$RTB_LIVE_FAILED_BASE" == 1 && ( "$1" == 3 || "$1" == 4 ) ]] && return 1
    return 0
}

# rtb_live_active — 0 when the switch turns any layer on (a batch failure does not change it: the reserve stays).
rtb_live_active() {
    _rtb_live_parse
    [[ -n "$RTB_LIVE_ON" ]]
}

# rtb_live_evidence — 0 when the switch turns a layer on and no live batch failed or was skipped (fell back).
rtb_live_evidence() {
    rtb_live_active && [[ "$RTB_LIVE_FELL_BACK" != 1 ]]
}

_rtb_live_np() { if declare -F rtb_wt_native >/dev/null 2>&1; then rtb_wt_native "$1"; else printf '%s' "$1"; fi; }

# _rtb_live_np_into <var> <path> — <var> = _rtb_live_np of <path>, cygpath run once per parent dir (no subshell per test).
_rtb_live_np_into() {
    local _rtb_lp="${2:-}" _rtb_ld
    _rtb_ld="${_rtb_lp%/*}"
    if [[ "$_rtb_lp" != */* || -z "$_rtb_ld" ]]; then printf -v "$1" '%s' "$_rtb_lp"; return 0; fi
    [[ -n "${RTB_LIVE_NP_DIR[$_rtb_ld]+x}" ]] || RTB_LIVE_NP_DIR[$_rtb_ld]="$(_rtb_live_np "$_rtb_ld")"
    printf -v "$1" '%s/%s' "${RTB_LIVE_NP_DIR[$_rtb_ld]}" "${_rtb_lp##*/}"
}

# _rtb_live_on_list <layers...> — the given layers that are on now, as "3,4", or "none".
_rtb_live_on_list() {
    local n out=""
    for n in "$@"; do rtb_live_layer_on "$n" && out+="${out:+,}$n"; done
    printf '%s' "${out:-none}"
}

# rtb_live_install — wraps rtb_exec_one (one 11-column capture line per call, whatever the switch) and
# rtb_branch_classify (the branch word per test). Idempotent.
rtb_live_install() {
    local def
    _rtb_live_parse
    if declare -F rtb_exec_one >/dev/null 2>&1 && ! declare -F rtb_exec_one_live_inner >/dev/null 2>&1; then
        def="$(declare -f rtb_exec_one)"
        eval "rtb_exec_one_live_inner${def#rtb_exec_one}"
        # shellcheck disable=SC2329  # called by the CLI and the branch stage
        rtb_exec_one() {
            local _rtb_live_rc=0
            rtb_exec_one_live_inner "$@" || _rtb_live_rc=$?
            _rtb_live_capture "$_rtb_live_rc" "$@"
            return "$_rtb_live_rc"
        }
    fi
    if declare -F rtb_branch_classify >/dev/null 2>&1 && ! declare -F rtb_branch_classify_live_inner >/dev/null 2>&1; then
        def="$(declare -f rtb_branch_classify)"
        eval "rtb_branch_classify_live_inner${def#rtb_branch_classify}"
        # shellcheck disable=SC2329  # called by the branch stage
        rtb_branch_classify() {
            RTB_LIVE_BR_WORD[$1]="$2"
            if [[ -n "$RTB_LIVE_LAST_REL" && "$RTB_LIVE_LAST_REL" == "${TESTS[$1]:-}" ]]; then
                RTB_LIVE_BR_EXC[$1]="$RTB_LIVE_LAST_EXC" RTB_LIVE_BR_RESDIR[$1]="$RTB_LIVE_LAST_RES"
            fi
            RTB_LIVE_LAST_REL=""
            rtb_branch_classify_live_inner "$@"
        }
    fi
    return 0
}

# _rtb_live_capture <rc> <wt> <rel> <timeout> <logdir> — append failures are discarded. A branch run also notes
# the named exceptions the old word keeps: a non-empty unknown state (record 6), a guard-only unrunnable FAIL.
_rtb_live_capture() {
    local side=merge-base rel
    [[ -n "${LOGDIR:-}" ]] || return 0
    [[ "${2:-}" != "${ROOT:-}" ]] || side=branch
    _rtb_decide_shadow_escape rel "${3:-}"
    { printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$side" "$rel" "${5:-}" "${RTB_EXEC_SEQ:-}" "$1" \
        "${RTB_EXEC_RC:-}" "${RTB_EXEC_TIMEDOUT:-}" "${RTB_EXEC_UNSUPPORTED:-}" "${RTB_EXEC_DECOY:-}" \
        "${RTB_EXEC_STATE:-}" "${RTB_EXEC_UNRUNNABLE:-}" >>"${LOGDIR}.live-capture.tsv"; } 2>/dev/null || :
    [[ "$side" == branch ]] || return 0
    RTB_LIVE_LAST_REL="${3:-}" RTB_LIVE_LAST_RES="${5:-}/${RTB_EXEC_SEQ:-}.res" RTB_LIVE_LAST_EXC=0
    case "${RTB_EXEC_STATE:-}" in ''|PASS|FAIL|SKIP) ;; *) RTB_LIVE_LAST_EXC=1 ;; esac
    if [[ "${RTB_EXEC_UNRUNNABLE:-}" == 1 ]] && rtb_branch_guard_only_fail "${5:-}/${RTB_EXEC_SEQ:-}.err"; then
        RTB_LIVE_LAST_EXC=1
    fi
    return 0
}

# _rtb_live_index_into <rel> — RTB_LIVE_I = the TESTS index of <rel>, or "".
_rtb_live_index_into() {
    local i
    RTB_LIVE_I=""
    declare -p TESTS >/dev/null 2>&1 || return 0
    for i in "${!TESTS[@]}"; do
        if [[ "${TESTS[$i]}" == "$1" ]]; then RTB_LIVE_I="$i"; return 0; fi
    done
}

# _rtb_live_input <stage> <rel> — one input row of the batch on stdout.
_rtb_live_input() {
    local i e r b rc=2 code=""
    _rtb_live_index_into "$2"; i="$RTB_LIVE_I"
    _rtb_decide_shadow_escape e "$2"
    if [[ "$1" == branch ]]; then
        declare -p BR_EXIT >/dev/null 2>&1 && code="${BR_EXIT[$2]:-}"
        printf '%s\t%s\n' "$e" "$code"
        return 0
    fi
    if [[ -z "$i" ]]; then printf '%s\t\t\t\t2\t\t\n' "$e"; return 0; fi
    _rtb_decide_shadow_escape r "${RUN_REL[i]:-}"
    _rtb_live_np_into b "${BR_RES[i]:-}"
    _rtb_decide_shadow_escape b "$b"
    if [[ -n "${B2:-}" && -n "${RUN_REL[i]:-}" ]] && rtb_live_active; then
        rc=0
        if [[ -n "${RUN_OLD[i]:-}" ]]; then rtb_test_changed "$B2" "$2" "${RUN_OLD[i]}" || rc=$?
        else rtb_test_changed "$B2" "$2" || rc=$?; fi
    fi
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$e" "$r" "${RTB_LIVE_BR_WORD[i]:-}" "$b" "$rc" "${CLS[i]:-}" "${DET[i]:-}"
}

# _rtb_live_fail <stage> <rel...> — the one fallback line, then the fallback itself.
_rtb_live_fail() {
    local stage="$1" rel
    shift
    RTB_LIVE_FELL_BACK=1
    if [[ "$stage" == branch ]]; then
        printf 'run-tests-baseline: live batch failed (branch): fallback to old path for layers %s\n' "$(_rtb_live_on_list 1 2 3 4)" >&2
        RTB_LIVE_FAILED_ALL=1
        return 0
    fi
    printf 'run-tests-baseline: live batch failed (base): fallback to old path for layers %s\n' "$(_rtb_live_on_list 3 4)" >&2
    RTB_LIVE_FAILED_BASE=1
    for rel in "$@"; do RTB_LIVE_OBS[$rel]=unknown; done
}

# rtb_live_batch <branch|base> <rel>... — one node over the rels within RTB_LIVE_BATCH_CAP; RTB_LIVE_ROW[<stage>:<rel>]
# = its output line. A base batch the budget cannot hold, or a batch without a temp dir, is skipped silently
# (base_observation unknown); every skip and failure sets RTB_LIVE_FELL_BACK, which keeps the run out of the evidence.
rtb_live_batch() {
    local stage="$1" pfx tmp="" cap total rc=0 rel k=0 line wt=""
    local -a args=() got=()
    shift
    [[ "$#" -gt 0 ]] || return 0
    cap="${RTB_LIVE_BATCH_CAP:-10}"
    if [[ "$stage" == base ]]; then
        total="${RTB_BUDGET_TOTAL:-600}"
        case "$total" in ''|*[!0-9]*|??????????*) total="${RTB_BUDGET_CEIL:-600}" ;; esac
        [[ "$((10#$total))" -le "${RTB_BUDGET_CEIL:-600}" ]] || total="${RTB_BUDGET_CEIL:-600}"
        if [[ $((10#$total - ${RTB_BUDGET_SAFETY:-45} - ${RTB_BUDGET_KILL_GRACE:-2} - SECONDS)) -lt "$cap" ]]; then
            for rel in "$@"; do RTB_LIVE_OBS[$rel]=unknown; done
            RTB_LIVE_FELL_BACK=1
            return 0
        fi
    fi
    # shellcheck source=bin/lib/timed-exec.sh
    declare -F timed_exec >/dev/null 2>&1 || . "$RTB_LIVE_LIB_DIR/timed-exec.sh"
    if [[ -n "${LOGDIR:-}" ]]; then pfx="${LOGDIR}.live-$stage"
    else tmp="$(mktemp -d)" || { RTB_LIVE_FELL_BACK=1; return 0; }; pfx="$tmp/live-$stage"; fi
    for rel in "$@"; do _rtb_live_input "$stage" "$rel"; done >"$pfx.in" 2>/dev/null
    _rtb_decide_shadow_native_capture "${LOGDIR:-$pfx}.live-capture.tsv" "$pfx.capture" 2>/dev/null
    args=(--stage "$stage" --input "$(_rtb_live_np "$pfx.in")" --capture "$(_rtb_live_np "$pfx.capture")")
    if [[ "$stage" == base ]]; then
        : >"$pfx.map"
        if [[ -n "${B2:-}" ]] && rtb_live_active; then rtb_rename_pairs "$ROOT" "$B2" . >"$pfx.map" 2>/dev/null; fi
        [[ -z "${WT:-}" ]] || wt="$(_rtb_live_np "$WT")"
        args+=(--map "$(_rtb_live_np "$pfx.map")" --root "$(_rtb_live_np "${ROOT:-}")" --base-wt "$wt")
    fi
    timed_exec "$cap" node "$(_rtb_live_np "$RTB_LIVE_JS")" "${args[@]}" >"$pfx.out" 2>"$pfx.err" </dev/null || rc=$?
    while IFS= read -r line; do got+=("$line"); done <"$pfx.out" 2>/dev/null
    rm -f "$pfx.in" "$pfx.capture" "$pfx.map" "$pfx.out" "$pfx.err"
    [[ -z "$tmp" ]] || rm -rf "$tmp"
    if [[ "$rc" -ne 0 || "${#got[@]}" -ne "$#" ]]; then
        _rtb_live_fail "$stage" "$@"
        return 0
    fi
    for rel in "$@"; do
        RTB_LIVE_ROW["$stage:$rel"]="${got[k]}"
        [[ "$stage" != base ]] || RTB_LIVE_OBS[$rel]="${got[k]%%$'\t'*}"
        k=$((k + 1))
    done
    return 0
}

# rtb_live_base_observation <rel> — the classification's 6th column (observed / not-observed / not-run / unknown).
rtb_live_base_observation() {
    printf '%s' "${RTB_LIVE_OBS[${1:-}]:-not-run}"
}

# rtb_live_obs_into <rel> — the same into RTB_LIVE_OBS_OUT (no subshell).
rtb_live_obs_into() {
    # shellcheck disable=SC2034  # read by the CLI
    RTB_LIVE_OBS_OUT="${RTB_LIVE_OBS[${1:-}]:-not-run}"
}

# rtb_live_branch_apply — after rtb_branch_stage: where layer 2 is on and the branch batch reads a word other
# than the old one (outside the named exceptions), the test is re-classified with that word and re-cached.
# shellcheck disable=SC2034  # CLS/DET/BR_* are the CLI's arrays
rtb_live_branch_apply() {
    local i t line word fp iv="" res
    local -a rels=() idx=()
    rtb_live_layer_on 2 || return 0
    for i in "${!TESTS[@]}"; do
        [[ -n "${RTB_LIVE_BR_WORD[i]:-}" ]] || continue
        rels+=("${TESTS[$i]}") idx+=("$i")
    done
    rtb_live_batch branch "${rels[@]}"
    rtb_live_layer_on 2 || return 0
    for i in "${idx[@]}"; do
        t="${TESTS[$i]}" line="${RTB_LIVE_ROW[branch:${TESTS[$i]}]:-}"
        word="${line#*$'\t'}"
        [[ -n "$line" && "${line%%$'\t'*}" != - && "$word" != - && "$word" != "${RTB_LIVE_BR_WORD[i]}" ]] || continue
        [[ "${RTB_LIVE_BR_EXC[i]:-0}" != 1 && -n "${RTB_LIVE_BR_RESDIR[i]:-}" ]] || continue
        printf 'run-tests-baseline: live: %s branch word %s (old path: %s)\n' "$t" "$word" "${RTB_LIVE_BR_WORD[i]}" >&2
        # Kept apart from ORACLE_* (rtb_live_base_apply writes those back): the shadow logs it as unrecorded.
        RTB_LIVE_BR_OLD_WORD[i]="${RTB_LIVE_BR_WORD[i]}" RTB_LIVE_BR_OLD_CLS[i]="${CLS[i]:-}" RTB_LIVE_BR_OLD_DET[i]="${DET[i]:-}"
        unset 'CLS[i]' 'DET[i]' 'BR_END[i]' 'BR_NOREC[i]' 'BR_DECOY[i]' 'BR_TIMEOUT[i]'
        fp="-"
        if [[ "$word" =~ $RTB_BRANCH_LINES_RE ]]; then
            BR_RES[i]="${RTB_LIVE_BR_RESDIR[i]}"
            fp="$(rtb_ledger_lines_store "${BR_RES[i]}" "$ROOT" "$ROOT" "$TMP_BASE")"
        else
            res="$LOGDIR-branch/cache-$i.res"
            BR_RES[i]="$res"; rm -rf "$res"; mkdir -p "$res" 2>/dev/null
        fi
        [[ -n "$iv" ]] || iv="$(rtb_branch_input_version "$ROOT" "$RTB_EVIDENCE" "$SID")"
        rtb_branch_cache_put "$iv" "$t" "$word" "$fp"
        rtb_branch_classify "$i" "$word" "${BR_EXIT[$t]:-}"
    done
    return 0
}

# rtb_live_base_guard_only <i> — the base stage's discrepancy-3 reading (layer 3): a decoy-flagged base FAIL whose
# only hits are command guard hits is that test's own FAIL, not root-decoy-hit-at-base. ORACLE_* keep the old reading,
# which rtb_live_base_apply restores when the base batch fails; the ledger row is fail-guard-only (classify.sh).
rtb_live_base_guard_only() {
    rtb_live_layer_on 3 && rtb_branch_guard_only_fail "$LOGDIR/$RTB_EXEC_SEQ.err" || return 1
    ORACLE_CLS[$1]="undetermined" ORACLE_NEWC[$1]=0 ORACLE_NEWH[$1]="[]"
    ORACLE_DET[$1]="root-decoy-hit-at-base${RUN_OLD[$1]:+-via-rename:${RUN_OLD[$1]}}"
    return 0
}

# rtb_live_base_apply — after the base loop: the base batch over RERUN (always: base_observation), then each test
# whose row's layers are on and whose decide reading differs takes it; ORACLE_* keep the old reading.
# shellcheck disable=SC2034  # CLS/DET/NEWC/NEWH are the CLI's arrays
rtb_live_base_apply() {
    local i obs row cls det nc nh apply old
    local -a rels=()
    for i in "${RERUN[@]}"; do rels+=("${TESTS[$i]}"); done
    rtb_live_batch base "${rels[@]}"
    # Layer 3 off now (a failed base batch): only the guard-only reading has set ORACLE_* so far; undo it.
    rtb_live_layer_on 3 || for i in "${RERUN[@]}"; do
        [[ -n "${ORACLE_CLS[i]+x}" ]] || continue
        CLS[i]="${ORACLE_CLS[i]}" DET[i]="${ORACLE_DET[i]}" NEWC[i]="${ORACLE_NEWC[i]}" NEWH[i]="${ORACLE_NEWH[i]}"
        unset 'ORACLE_CLS[i]' 'ORACLE_DET[i]' 'ORACLE_NEWC[i]' 'ORACLE_NEWH[i]'
    done
    for i in "${RERUN[@]}"; do
        IFS=$'\t' read -r obs row cls det nc nh apply <<<"${RTB_LIVE_ROW[base:${TESTS[$i]}]:-}"
        [[ "${apply:-0}" == 1 && -n "${obs:-}" ]] || continue
        case "$row" in
            ii-*) rtb_live_layer_on 3 || continue ;;
            iii-*) { rtb_live_layer_on 2 && rtb_live_layer_on 3; } || continue ;;
            iv-*) { rtb_live_layer_on 3 && rtb_live_layer_on 4; } || continue ;;
            *) continue ;;
        esac
        old="${DET[i]:-}"
        [[ "$cls" != "${CLS[i]:-}" || "$det" != "${old%%-via-rename:*}" ]] || continue
        if [[ -z "${ORACLE_CLS[i]+x}" ]]; then
            ORACLE_CLS[i]="${CLS[i]:-}" ORACLE_DET[i]="$old" ORACLE_NEWC[i]="${NEWC[i]:-0}" ORACLE_NEWH[i]="${NEWH[i]:-[]}"
        fi
        printf 'run-tests-baseline: live: %s %s %s (old path: %s %s, %s)\n' "${TESTS[$i]}" "$cls" "$det" "${CLS[i]:-}" "$old" "$row" >&2
        CLS[i]="$cls" DET[i]="$det" NEWC[i]="$nc" NEWH[i]="$nh"
        rtb_cls_append_via "$i" "${RUN_OLD[i]:-}"
    done
    [[ -z "${LOGDIR:-}" ]] || rm -f "${LOGDIR}.live-capture.tsv"
    return 0
}

if ! declare -F _rtb_decide_shadow_escape >/dev/null 2>&1; then
    # shellcheck source=bin/lib/run-tests-baseline-decide-shadow.sh
    . "$RTB_LIVE_LIB_DIR/run-tests-baseline-decide-shadow.sh"
fi
