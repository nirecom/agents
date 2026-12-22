#!/usr/bin/env bash
# Opt-in window over the run-all duration ledger (#3093). Source-only.
# run_all_dur_lookup keeps returning the newest line per key; this reader returns, per key, how many of
# the newest N completed measurements exist and their maximum, so an older slow run is not hidden by a
# newer fast or interrupted one. Reads newest segment first, and later lines first inside a segment.
# Needs RUN_ALL_DUR_REPO_ID already memoised in this shell (run_all_dur_lookup or run_all_dur_repo_id).

case "${BASH_SOURCE[0]}" in
  */*) RUN_ALL_DUR_WINDOW_LIB_DIR="${BASH_SOURCE[0]%/*}" ;;
  *)   RUN_ALL_DUR_WINDOW_LIB_DIR="." ;;
esac
if ! declare -F run_all_dur_lookup >/dev/null 2>&1; then
    # shellcheck source=bin/lib/run-all-durations.sh
    . "$RUN_ALL_DUR_WINDOW_LIB_DIR/run-all-durations.sh" || return 1
fi

# run_all_dur_window <ledger-dir> <N> <ids-file> — `<id>\t<key>` lines in; `<id>\t<n>\t<max>` lines out on
# stdout in the same order (<n> 0 and <max> empty when the key has no completed measurement).
# Rows other than `completed` are skipped and never push a completed row out. Always returns 0.
run_all_dur_window() {
    local dir="${1:-}" n="${2:-}" ids="${3:-}" LC_ALL=C LC_CTYPE=C
    case "$n" in ''|*[!0-9]*) return 0 ;; esac
    [ -n "$ids" ] && [ -s "$ids" ] || return 0
    [ -n "$RUN_ALL_DUR_REPO_ID" ] || return 0
    command -v awk >/dev/null 2>&1 || return 0
    run_all_dur_host_token >/dev/null
    run_all_dur_segments_into "$dir" "$RUN_ALL_DUR_HOST_TOKEN"
    LC_ALL=C awk -v RID="$RUN_ALL_DUR_REPO_ID" -v N="$((10#$n))" -v MAXREC="$RUN_ALL_DUR_MAX_RECORDS" "$RUN_ALL_DUR_AWK_PARSE"'
function flush(   k, j, v) {
    for (k in cnt) {
        for (j = cnt[k]; j >= 1 && got[k] + 0 < N; j--) {
            got[k]++
            v = buf[k, j]
            if (!(k in mx) || v > mx[k]) mx[k] = v
        }
    }
    split("", cnt); split("", buf)
}
NR == FNR {
    p = index($0, "\t")
    if (p == 0) next
    n++; id[n] = substr($0, 1, p - 1); key[n] = substr($0, p + 1); want[key[n]] = 1
    next
}
{
    if (++nline > MAXREC) exit
    if (FILENAME != pf) { flush(); pf = FILENAME }
    if (substr($0, 1, 1) == "#") next
    if (!dur_parse($0) || P_RID != RID || !(P_KEY in want) || P_TERM != "completed") next
    buf[P_KEY, ++cnt[P_KEY]] = P_SECS + 0
}
END {
    flush()
    for (j = 1; j <= n; j++) print id[j] "\t" (got[key[j]] + 0) "\t" ((key[j] in mx) ? mx[key[j]] : "")
}
' "$ids" "${RUN_ALL_DUR_SEGMENTS_OUT[@]}" 2>/dev/null || true
    return 0
}
