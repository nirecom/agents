#!/usr/bin/env bash
# One test re-run at the merge base for bin/run-tests-baseline (#2431). Source-only.
# rtb_exec_one <wt> <rel-path> <timeout> <logdir> runs the test through the test abstract node
# (#2488: bin/lib/test-abstract-node.js run-file, on the node TEST_COMPUTE_NODE names), which on
# the local node launches run_all_exec exactly as tests/run-all.sh would. The default <timeout>
# is owned by run-tests-baseline-timeout.sh (RTB_TIMEOUT_DEFAULT). Outcomes come from
# <logdir>/<i>.{state,timedout,unrunnable,unsupported,decoyhit,rc} markers, never from the exit
# code alone: RTB_EXEC_STATE ("" from a launcher that predates #2501), RTB_EXEC_TIMEDOUT,
# RTB_EXEC_UNRUNNABLE, RTB_EXEC_UNSUPPORTED (not launched), RTB_EXEC_DECOY (any decoy hit).
# The carried keys (RUN_TL3, RUN_TL4, TL3_MODEL, TL3_LAUNCH_LEDGER) reach the test via this checkout's run_all_carried_read, base old or new (#2997).

case "${BASH_SOURCE[0]}" in
  */*) RTB_EXEC_LIB_DIR="${BASH_SOURCE[0]%/*}" ;;
  *)   RTB_EXEC_LIB_DIR="." ;;
esac
# shellcheck source=bin/lib/run-tests-baseline-timeout.sh
. "$RTB_EXEC_LIB_DIR/run-tests-baseline-timeout.sh" || return 1

RTB_EXEC_RC=""
RTB_EXEC_TIMEDOUT=""
RTB_EXEC_UNSUPPORTED=""
RTB_EXEC_DECOY=""
RTB_EXEC_STATE=""
RTB_EXEC_UNRUNNABLE=""
RTB_EXEC_SEQ=0

# rtb_exec_kill_group <pid> <signal> — the job's process group first, the pid as fallback.
rtb_exec_kill_group() {
    kill "-$2" -- "-$1" 2>/dev/null || kill "-$2" "$1" 2>/dev/null || true
}

# rtb_base_predates_root_names <root> <commit> — 0 when <commit> carries a top-level
# profile-snippet.sh that does not name AGENTS_MAIN_ROOT (its tests cannot run under
# today's root names); 1 otherwise, including when the commit has no such file.
rtb_base_predates_root_names() {
    local root="${1:-}" commit="${2:-}" body
    [ -n "$root" ] && [ -n "$commit" ] || return 1
    body="$(git -C "$root" show "$commit:profile-snippet.sh" 2>/dev/null)" || return 1
    case "$body" in *AGENTS_MAIN_ROOT*) return 1 ;; esac
    return 0
}

# rtb_base_predates_case_detail <base-wt> — 0 when <base-wt> has a tests/lib/harness.sh that does
# not write fail-details.tsv (#2956: its failures leave no detail to compare); 1 otherwise,
# including a base with no harness.sh (a fixture). A tree git cannot grep is read directly.
rtb_base_predates_case_detail() {
    local wt="${1:-}" rc
    [ -n "$wt" ] && [ -f "$wt/tests/lib/harness.sh" ] || return 1
    git -C "$wt" grep -q -F 'fail-details.tsv' -- tests/lib/harness.sh 2>/dev/null
    rc=$?
    [ "$rc" -gt 1 ] && { grep -q -F 'fail-details.tsv' "$wt/tests/lib/harness.sh" 2>/dev/null; rc=$?; }
    [ "$rc" -eq 1 ]
}

# The run crosses native node (bash -> node -> bash). On MSYS that hop rewrites path-like values
# (HOME, TMP, ... always; others by heuristic). rtb_exec_hop_save, called just before node, saves
# RTB_EXEC_HOP_VARS verbatim and sets MSYS2_ENV_CONV_EXCL='*' for the hop; rtb_exec_hop_restore,
# called first in local-run-file.sh, puts the caller's values back, so the test sees what an
# in-process run saw. Elsewhere both are no-ops in effect.
RTB_EXEC_HOP_VARS="MSYS2_ENV_CONV_EXCL HOME TMPDIR TMP TEMP PATH LD_LIBRARY_PATH"
rtb_exec_hop_save() {
    local v
    for v in $RTB_EXEC_HOP_VARS; do
        if [ -n "${!v+x}" ]; then export "RTB_EXEC_HOP_$v=set:${!v}"; else export "RTB_EXEC_HOP_$v=unset"; fi
    done
    export MSYS2_ENV_CONV_EXCL='*'
}
rtb_exec_hop_restore() {
    local v s val
    for v in $RTB_EXEC_HOP_VARS; do
        s="RTB_EXEC_HOP_$v"
        val="${!s-}"
        case "$val" in
            set:*) export "$v=${val#set:}" ;;
            unset) unset "$v" ;;
        esac
        unset "$s"
    done
}

rtb_exec_one() {
    local wt="${1:-}" rel="${2:-}" timeout="${3:-$RTB_TIMEOUT_DEFAULT}" logdir="${4:-}"
    local i carried cur line cli
    RTB_EXEC_RC=""
    RTB_EXEC_TIMEDOUT=""
    RTB_EXEC_UNSUPPORTED=""
    RTB_EXEC_DECOY=""
    RTB_EXEC_STATE=""
    RTB_EXEC_UNRUNNABLE=""
    [ -n "$wt" ] && [ -n "$rel" ] && [ -n "$logdir" ] || return 2
    case "$timeout" in ''|*[!0-9]*) timeout="$RTB_TIMEOUT_DEFAULT" ;; esac
    mkdir -p "$logdir" 2>/dev/null || return 2
    [ -f "$wt/bin/lib/run-all-launch.sh" ] || [ -f "$RTB_EXEC_LIB_DIR/run-all-launch.sh" ] || return 2

    # The run is a separate process: values this shell holds unexported (RUN_TL3 / RUN_TL4) are
    # read here and exported to it, so it sees what an in-process run saw (#2997).
    carried=""
    cur="$RTB_EXEC_LIB_DIR/run-all-launch.sh"
    if [ -f "$cur" ]; then
        # shellcheck source=bin/lib/run-all-launch.sh
        carried="$( . "$cur" >/dev/null 2>&1 && run_all_carried_read 2>/dev/null )" || carried=""
    fi
    cli="$RTB_EXEC_LIB_DIR/test-abstract-node.js"
    if command -v cygpath >/dev/null 2>&1; then cli="$(cygpath -m "$cli")"; fi

    RTB_EXEC_SEQ=$((RTB_EXEC_SEQ + 1))
    i="$RTB_EXEC_SEQ"
    rm -f "$logdir/$i.rc" "$logdir/$i.nolaunch" "$logdir/$i.state" "$logdir/$i.timedout" \
        "$logdir/$i.unsupported" "$logdir/$i.decoyhit" "$logdir/$i.unrunnable"
    (
        while IFS= read -r line; do
            # shellcheck disable=SC2163  # line holds KEY=VALUE
            if [ -n "$line" ]; then export "$line"; fi
        done <<<"$carried"
        rtb_exec_hop_save
        exec node "$cli" run-file --wt "$wt" --rel "$rel" --timeout "$timeout" --logdir "$logdir" --seq "$i"
    ) </dev/null >/dev/null
    [ -e "$logdir/$i.nolaunch" ] && return 2
    [ -f "$logdir/$i.rc" ] || return 2

    # shellcheck disable=SC2034  # outputs read by the sourcing caller
    RTB_EXEC_RC="$(tr -d '\r\n' <"$logdir/$i.rc")"
    # shellcheck disable=SC2034
    if [ -e "$logdir/$i.timedout" ]; then RTB_EXEC_TIMEDOUT=1; else RTB_EXEC_TIMEDOUT=0; fi
    # shellcheck disable=SC2034
    if [ -e "$logdir/$i.unsupported" ]; then RTB_EXEC_UNSUPPORTED=1; else RTB_EXEC_UNSUPPORTED=0; fi
    # shellcheck disable=SC2034
    if [ -e "$logdir/$i.decoyhit" ]; then RTB_EXEC_DECOY=1; else RTB_EXEC_DECOY=0; fi
    # shellcheck disable=SC2034
    if [ -e "$logdir/$i.unrunnable" ]; then RTB_EXEC_UNRUNNABLE=1; else RTB_EXEC_UNRUNNABLE=0; fi
    # shellcheck disable=SC2034
    if [ -f "$logdir/$i.state" ]; then RTB_EXEC_STATE="$(tr -d '\r\n' <"$logdir/$i.state")"; fi
    return 0
}
