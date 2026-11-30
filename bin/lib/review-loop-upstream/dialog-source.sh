#!/usr/bin/env bash
# bin/lib/review-loop-upstream/dialog-source.sh — sourced by bin/review-loop-upstream (#3170 S4-5).
# ds_emit <list output> prints one DIALOG_SOURCE=<value> line per group of up to 4 rows whose
# prior_choice (column 9) is empty: the metadata.source of one upstream-inconsistency dialog,
# encoded by hooks/lib/upstream-b-source.js (f=FMT, c=cycle, e=next-round reentry, r=ROUND,
# q=reviewer:<id>><column 7>). A group that does not encode prints nothing.

DS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"

# ds_reentry — the reentry `bin/review-rounds next-round` reports for SID / FMT, or nothing.
ds_reentry() {
    node "$DS_ROOT/bin/review-rounds" next-round --session "$SID" --format "$FMT" 2>/dev/null \
        | awk -F= '$1=="reentry"{sub(/\r$/,"",$2); print $2; exit}'
}

ds_emit() {
    local items=() group=() reentry cyc="" c id ret i v
    # awk picks the columns: a tab is IFS whitespace, so `read` would merge an empty middle field.
    while IFS=$'\t' read -r c id ret; do
        cyc="$c"
        items+=("reviewer:$id>$ret")
    done < <(printf '%s\n' "$1" | awk -F'\t' '{sub(/\r$/,"")} NF >= 7 && $9 == "" {print $1 "\t" $2 "\t" $7}')
    [ "${#items[@]}" -gt 0 ] || return 0
    reentry="$(ds_reentry)"
    [[ "$reentry" =~ ^[0-9]+$ ]] || return 0
    for ((i = 0; i < ${#items[@]}; i += 4)); do
        group=("${items[@]:i:4}")
        v="$(node "$DS_ROOT/hooks/lib/upstream-b-source.js" encode "$FMT" "$cyc" "$reentry" "$ROUND" "${group[@]}" 2>/dev/null)" || continue
        v="${v%$'\r'}"
        [ -n "$v" ] && printf 'DIALOG_SOURCE=%s\n' "$v"
    done
    return 0
}
