#!/usr/bin/env bash
# tests/bin/feature-2411-route-language-columns-time.sh
# Tests: bin/find-tests-for-source.sh
# Tags: TL2, bin, test-route, test-language-registry, scope:issue-specific, dup-group-keep:time-hard-limit
# Issue #2411: --with-time alone adds one last column to the flagless row. Combined with
# --with-language: feature-2411-route-language-columns-time-language.sh.
# TL3 gap: /write-tests and /review-tests reading the new columns in a live run
# (mitigation: tests/bin/feature-2075-append-destination-skill-static.sh).
set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPBASE="$(make_tmp)"
readonly TMPBASE
trap 'rm -rf "$TMPBASE"' EXIT
harness_isolate "$TMPBASE/iso"
# shellcheck source=feature-2411-route-language/common.sh
. "$(dirname "${BASH_SOURCE[0]}")/feature-2411-route-language/common.sh"

run_q --sources "${SRC_Q[@]}"; N_SRC="$Q_OUT"
Q_TIME=1
run_q --sources "${SRC_Q[@]}"; T_SRC="$Q_OUT"; T_SRC_RC="$Q_RC"
Q_TIME=0

# nf_set <output> — the distinct field counts of its rows, comma-joined.
nf_set() { printf '%s\n' "$1" | awk -F'\t' '{print NF}' | sort -u | paste -sd, -; }

case_begin "with-time-adds-exactly-one-last-column" "bin/find-tests-for-source.sh"
assert_eq "--with-time rc=$T_SRC_RC" "--with-time rc=0"
assert_eq "--with-time field counts=$(nf_set "$T_SRC")" "--with-time field counts=9"
assert_eq "no flag field counts=$(nf_set "$N_SRC")" "no flag field counts=8"
if [ -n "$T_SRC" ] && [ "$(printf '%s\n' "$T_SRC" | cut -f 1-8)" = "$N_SRC" ]; then
  pass "--with-time: columns 1-8 equal the run without the flag"
else
  fail "--with-time columns 1-8" "differ from the run without the flag"
fi
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
