#!/usr/bin/env bash
# The maintenance class (#2488): a run-all started with TEST_LANES_CLASS=maintenance (the test
# debt audit) yields the run-all lane pool to user runs and keeps one dedicated lane outside it.
# User runs share the pool as before; the first maintenance run's per-run lane cap is
# min(TEST_MAX_JOBS_MAINTENANCE, demand, max(1, pool - the user caps)), 1 being its dedicated
# lane. The dedicated lane is lane max(logical CPU count, 1024) + 1, outside the
# run-all lanes 1..N-1 and the find-tests lanes 1..N. Sourced by test-host-lanes.sh only.
# shellcheck disable=SC2034  # globals shared with the other lane libraries

_THL_CLASS=""
_THL_MCAP=1
_THL_MCAP_RAW=""
_THL_MCAP_READ=0
_THL_MAINT_IDX=0
_THL_MAINT_LANE=""
THL_PRC_WHY=()

# _thl_maint_mcap <pool> — _THL_MCAP = TEST_MAX_JOBS_MAINTENANCE (env, else .env), else <pool>.
# Read once per process; a value that is not a positive integer falls back with one warning.
_thl_maint_mcap() {
    if [ "$_THL_MCAP_READ" = 0 ]; then
        _THL_MCAP_READ=1
        _THL_MCAP_RAW="${TEST_MAX_JOBS_MAINTENANCE:-}"
        if [ -z "$_THL_MCAP_RAW" ]; then
            run_all_dotenv_value TEST_MAX_JOBS_MAINTENANCE
            _THL_MCAP_RAW="$RUN_ALL_DOTENV_VALUE"
        fi
        if [ -n "$_THL_MCAP_RAW" ] && ! [[ $_THL_MCAP_RAW =~ ^[1-9][0-9]{0,6}$ ]]; then
            printf '[lanes] TEST_MAX_JOBS_MAINTENANCE is not a positive integer; the maintenance cap is the pool\n' >&2
            _THL_MCAP_RAW=""
        fi
    fi
    _THL_MCAP="${_THL_MCAP_RAW:-$1}"
    return 0
}

# _thl_lanes_class — _THL_CLASS from TEST_LANES_CLASS: maintenance, else empty (a user run); a
# value other than maintenance or user gives one warning. Also reads the maintenance cap once.
_thl_lanes_class() {
    _THL_CLASS=""
    case "${TEST_LANES_CLASS:-}" in
        maintenance) _THL_CLASS=maintenance ;;
        ''|user) ;;
        *) printf '[lanes] TEST_LANES_CLASS is neither maintenance nor user; this run is a user run\n' >&2 ;;
    esac
    _thl_maint_mcap 1
    return 0
}

# _thl_per_run_cap_cls <pool> <mcap> <class:demand>... — THL_PRC_ALLOC (every run's per-run
# lane cap in input order) and THL_PRC_WHY (maintenance-yield when the user caps bound a
# maintenance run, maintenance-cap when <mcap> did, else empty). A later maintenance run gets
# min(mcap, demand, what is left of the pool), 0 once nothing is.
_thl_per_run_cap_cls() {
    local pool="$1" mcap="$2" a i rem lim c alone first=1
    shift 2
    local -a cls=() dem=() udem=() uidx=() ucap=()
    [[ $mcap =~ ^[1-9][0-9]*$ ]] || mcap="$pool"
    for a in "$@"; do cls+=("${a%%:*}"); dem+=("${a#*:}"); done
    for ((i = 0; i < ${#cls[@]}; i++)); do
        [[ ${dem[i]} =~ ^[1-9][0-9]*$ ]] || dem[i]=1
        [ "${cls[i]}" = maintenance ] && continue
        uidx+=("$i"); udem+=("${dem[i]}")
    done
    _thl_per_run_cap_all "$pool" ${udem[@]+"${udem[@]}"}
    ucap=(${THL_PRC_ALLOC[@]+"${THL_PRC_ALLOC[@]}"})
    THL_PRC_ALLOC=(); THL_PRC_WHY=()
    rem="$pool"
    for ((i = 0; i < ${#uidx[@]}; i++)); do
        THL_PRC_ALLOC[uidx[i]]="${ucap[i]:-0}"; rem=$((rem - ${ucap[i]:-0}))
    done
    for ((i = 0; i < ${#cls[@]}; i++)); do
        THL_PRC_WHY[i]=""
        [ "${cls[i]}" = maintenance ] || continue
        lim="$rem"
        [ "$first" = 1 ] && [ "$lim" -lt 1 ] && lim=1
        c="$mcap"; [ "$c" -le "${dem[i]}" ] || c="${dem[i]}"; [ "$c" -le "$lim" ] || c="$lim"
        alone="${dem[i]}"; [ "$alone" -le "$pool" ] || alone="$pool"
        if [ "$c" -lt "$alone" ]; then
            if [ "$lim" -lt "$mcap" ] && [ "$lim" -lt "${dem[i]}" ]; then THL_PRC_WHY[i]=maintenance-yield
            else THL_PRC_WHY[i]=maintenance-cap; fi
        fi
        THL_PRC_ALLOC[i]="$c"
        if [ "$first" = 1 ] && [ "$c" -ge 1 ]; then rem=$((rem - c + 1)); else rem=$((rem - c)); fi
        first=0
    done
    return 0
}

# _thl_ps_cap <pool> — _thl_per_run_cap_cls over the presence scan (_THL_PS_CL / _THL_PS_DM),
# the maintenance cap defaulting to <pool>.
_thl_ps_cap() {
    local i
    local -a a=()
    for ((i = 0; i < ${#_THL_PS_DM[@]}; i++)); do a+=("${_THL_PS_CL[i]:-}:${_THL_PS_DM[i]}"); done
    _thl_maint_mcap "$1"
    _thl_per_run_cap_cls "$1" "$_THL_MCAP" ${a[@]+"${a[@]}"}
}

# _thl_maint_lane_index — print and set _THL_MAINT_IDX, the dedicated lane's index. It never
# reads a run's own max jobs per host, so runs with different caps agree on one lane; 1024 is
# the largest max jobs per host run_all_valid_max_jobs accepts.
_thl_maint_lane_index() {
    local c
    run_all_logical_cpu_count
    c="${RUN_ALL_LOGICAL_CPU_COUNT:-}"
    [[ $c =~ ^[0-9]+$ ]] || c=0
    [ "$c" -ge 1024 ] || c=1024
    _THL_MAINT_IDX=$((c + 1))
    printf '%s\n' "$_THL_MAINT_IDX"
}

# _thl_maint_lane_claim — take the dedicated lane under THL_TOKEN (after one stale reclaim when
# a dead run left it); 1 when another maintenance run holds it. Sets _THL_MAINT_LANE.
_thl_maint_lane_claim() {
    local s="$THL_CACHE_ROOT/slots" i
    _thl_maint_lane_index >/dev/null
    i="$_THL_MAINT_IDX"
    [ -d "$s" ] || mkdir -p "$s" 2>/dev/null
    [ -d "$s" ] || return 1
    _thl_now
    if _thl_claim "$s" "$i" run-all || { _thl_reclaim_sweep "$s" "$i" "$i" && _thl_claim "$s" "$i" run-all; }; then
        _THL_MAINT_LANE="$i"
        return 0
    fi
    return 1
}

# _thl_maint_lease_start — for a maintenance run, take the dedicated lane and, without waiting,
# the free pool lanes up to the start width (THL_GRANTED counts the dedicated lane); 1 for a
# user run or when the dedicated lane is held, so the caller waits as for any run.
_thl_maint_lease_start() {
    local want
    [ "$_THL_CLASS" = maintenance ] || return 1
    THL_GRANTED=0; THL_SLOTS=""
    _thl_maint_lane_claim || return 1
    _thl_start_width
    want="$_THL_START_W"; [ "$want" -ge 1 ] || want=1
    THL_PER_RUN_CAP="$want"
    _thl_acquire_more run-all "$want" 1 "$_THL_LEASE_TOP" asc
    return 0
}
