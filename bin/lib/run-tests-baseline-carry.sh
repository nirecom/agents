# shellcheck shell=bash
# bin/lib/run-tests-baseline-carry.sh — the kept classification of the same interval (#3088). Source-only.
# `failing` hands back PRIOR_KEY / PRIOR lines only for the current run_tests seq; rtb_carry_apply keeps
# them only when HEAD and the merge base (MB_KEY_BASE) are the same too. A `carry` row is classified and
# skipped by both stages; a `rerun` row keeps only its attempted mark, which orders the next launches.

RTB_PRIOR_HEAD="" RTB_PRIOR_BASE=""
declare -gA RTB_PRIOR_DISP=() RTB_PRIOR_A=() RTB_PRIOR_CLS=() RTB_PRIOR_DET=() RTB_PRIOR_NC=() RTB_PRIOR_NH=() RTB_PRIOR_OBS=()
declare -gA RTB_PRIOR_SCOPE=() RTB_PRIOR_SDIG=()
# shellcheck disable=SC2034  # RTB_CARRY is read by the decide shadow
declare -ga RTB_CARRY=() RTB_PRIOR_ATT=()

# rtb_carry_parse_line <line> — one PRIOR_KEY / PRIOR line of `failing` into RTB_PRIOR_* (keyed on path).
rtb_carry_parse_line() {
    local rest k p
    local -a f=()
    case "$1" in
        PRIOR_KEY$'\t'*)
            rest="${1#PRIOR_KEY$'\t'}"
            RTB_PRIOR_HEAD="${rest%%$'\t'*}" RTB_PRIOR_BASE="${rest#*$'\t'}" ;;
        PRIOR$'\t'*)
            # Split by hand: `read` with a tab IFS would merge an empty column into the next.
            rest="${1#PRIOR$'\t'}"
            for k in 0 1 2 3 4 5 6; do
                [[ "$rest" == *$'\t'* ]] || return 0
                f[k]="${rest%%$'\t'*}" rest="${rest#*$'\t'}"
            done
            # #3093: a scope and its digest may precede the path; without them the row is undeterminable / `-`.
            local scope="undeterminable" sdig="-" s="${rest%%$'\t'*}" r2="${rest#*$'\t'}"
            if [[ "$rest" == *$'\t'* && "$r2" == *$'\t'* ]] && [[ "$s" == outside || "$s" == inside || "$s" == undeterminable ]]; then
                scope="$s" sdig="${r2%%$'\t'*}" rest="${r2#*$'\t'}"
            fi
            p="$rest"
            [[ -n "$p" ]] || return 0
            local disp="${f[0]}" att="${f[1]}" cls="${f[2]}" det="${f[3]}" nc="${f[4]}" nh="${f[5]}" obs="${f[6]}"
            RTB_PRIOR_DISP[$p]="$disp" RTB_PRIOR_A[$p]="$att" RTB_PRIOR_CLS[$p]="$cls" RTB_PRIOR_DET[$p]="$det"
            RTB_PRIOR_NC[$p]="$nc" RTB_PRIOR_NH[$p]="$nh" RTB_PRIOR_OBS[$p]="$obs"
            RTB_PRIOR_SCOPE[$p]="$scope" RTB_PRIOR_SDIG[$p]="$sdig" ;;
    esac
    return 0
}

_rtb_carry_clear() {
    RTB_PRIOR_HEAD="" RTB_PRIOR_BASE=""
    RTB_PRIOR_DISP=() RTB_PRIOR_A=() RTB_PRIOR_CLS=() RTB_PRIOR_DET=() RTB_PRIOR_NC=() RTB_PRIOR_NH=() RTB_PRIOR_OBS=()
    RTB_PRIOR_SCOPE=() RTB_PRIOR_SDIG=() RTB_PRIOR_ATT=()
}

# rtb_carry_apply — reads the CLI's TESTS, HEAD_SHA and MB_KEY_BASE; fills CLS / DET / NEWC / NEWH,
# SCOPE / SDIG / SREASON, RTB_LIVE_OBS and RTB_CARRY for each carried row, RTB_PRIOR_ATT for each re-run row.
# shellcheck disable=SC2034  # CLS/DET/NEWC/NEWH/SCOPE/SDIG/SREASON are the CLI's arrays
rtb_carry_apply() {
    local i t
    [[ -n "$RTB_PRIOR_HEAD" ]] || { _rtb_carry_clear; return 0; }
    if [[ -z "${MB_KEY_BASE:-}" || "$RTB_PRIOR_HEAD" == "-" || "$RTB_PRIOR_HEAD" != "${HEAD_SHA:-}" \
        || "$RTB_PRIOR_BASE" != "$MB_KEY_BASE" ]]; then
        printf 'run-tests-baseline: prior classification discarded (head/base changed or unresolved)\n' >&2
        _rtb_carry_clear
        return 0
    fi
    for i in "${!TESTS[@]}"; do
        t="${TESTS[$i]}"
        case "${RTB_PRIOR_DISP[$t]:-}" in
            carry)
                CLS[i]="${RTB_PRIOR_CLS[$t]}" DET[i]="${RTB_PRIOR_DET[$t]}"
                NEWC[i]="${RTB_PRIOR_NC[$t]}" NEWH[i]="${RTB_PRIOR_NH[$t]}"
                # RTB_LIVE_OBS is the live lib's associative array, keyed on path.
                RTB_LIVE_OBS["$t"]="${RTB_PRIOR_OBS[$t]}" RTB_CARRY[i]=1
                SCOPE[i]="${RTB_PRIOR_SCOPE[$t]}" SDIG[i]="${RTB_PRIOR_SDIG[$t]}" SREASON[i]="carried from the previous run" ;;
            rerun) RTB_PRIOR_ATT[i]="${RTB_PRIOR_A[$t]}" ;;
        esac
    done
    return 0
}

# rtb_carry_order <idx...> — the indexes, one per line: not attempted last run first, then shortest
# measured (unmeasured last), then index. With no prior classification: the measured order alone.
rtb_carry_order() {
    local i
    [[ "$#" -gt 0 ]] || return 0
    for i in "$@"; do
        printf '%s\t%s\t%s\n' "${RTB_PRIOR_ATT[i]:-0}" "${RTB_TIMEOUT_LEDGER[$i]:-999999999}" "$i"
    done | sort -t $'\t' -k1,1n -k2,2n -k3,3n | cut -f3
}
