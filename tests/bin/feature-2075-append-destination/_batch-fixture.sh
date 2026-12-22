#!/usr/bin/env bash
# Corpus and comparison shared by E7 (edge-batch-cases.sh) and E8
# (edge-batch-sources-cases.sh). Holds no cases. Builds the corpus as R.
# shellcheck shell=bash

if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "_batch-fixture.sh: source only" >&2; exit 1; fi

# ── E7 (EQ2) / E8 (EQ3) one batched call == the concatenation of K single calls
# e78_check <id> <flag> <query...> — the batch must not reorder, merge or drop rows.
e78_check() {
    local id="$1" flag="$2" q concat="" batch_rc
    shift 2
    local -a args=()
    for q in "$@"; do args+=("$flag" "$q"); done
    run_helper --root "$R" "${args[@]}"
    local batch="$OUT"
    batch_rc="$RC"
    # The single calls are independent read-only runs, so they go three at a time; their
    # outputs are joined back in query order.
    local tmpd i=0 j
    tmpd="$(mktemp -d)"
    for q in "$@"; do
        ( run_helper --root "$R" "$flag" "$q"; printf '%s' "$OUT" >"$tmpd/$i" ) &
        i=$((i + 1))
        if [ $((i % 3)) -eq 0 ]; then wait; fi
    done
    wait
    for ((j = 0; j < i; j++)); do
        OUT="$(cat "$tmpd/$j")"
        concat="${concat:+$concat$'\n'}$OUT"
    done
    rm -rf "$tmpd"
    check_eq "$id the batched call exits 0" "0" "$batch_rc"
    check_eq "$id the batch has one row per query" "$#" "$(nrows "$batch")"
    check_eq "$id the batch equals the concatenated single calls" "$concat" "$batch"
}
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "src/x.sh,src/y.sh" "scope:common" 20
add_test_file "$R" "bin/b.sh" "src/x.sh" "scope:common" 30
add_test_file "$R" "hooks/we,ird.sh" "src/z.sh" "scope:common" 40
add_broken_test_file "$R" "bin/dup.sh" duplicate_header
add_broken_test_file "$R" "bin/late.sh" late_header
add_broken_test_file "$R" "bin/malformed.sh" malformed_header
add_broken_test_file "$R" "bin/nohdr.sh" no_tests_header
add_test_file "$R" "_archive/old.sh" "src/x.sh" "scope:common" 10
