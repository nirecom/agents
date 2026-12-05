#!/usr/bin/env bash
# tests/bin/feature-2411-route-language-columns-time-language.sh
# Tests: bin/find-tests-for-source.sh
# Tags: TL2, bin, test-route, test-language-registry, scope:issue-specific, dup-group-keep:time-hard-limit
# Issue #2411: --with-time after --with-language keeps columns 1-10 and adds one last column.
# --with-time alone: feature-2411-route-language-columns-time.sh.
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

Q_WITH=1
run_q --sources "${SRC_Q[@]}"; F_SRC="$Q_OUT"
Q_TIME=1
run_q --sources "${SRC_Q[@]}"; TL_SRC="$Q_OUT"; TL_SRC_RC="$Q_RC"
Q_WITH=0
Q_TIME=0

# nf_set <output> — the distinct field counts of its rows, comma-joined.
nf_set() { printf '%s\n' "$1" | awk -F'\t' '{print NF}' | sort -u | paste -sd, -; }

case_begin "with-time-adds-exactly-one-last-column" "bin/find-tests-for-source.sh"
assert_eq "--with-time --with-language rc=$TL_SRC_RC" "--with-time --with-language rc=0"
assert_eq "both flags field counts=$(nf_set "$TL_SRC")" "both flags field counts=11"
assert_eq "--with-language field counts=$(nf_set "$F_SRC")" "--with-language field counts=10"
if [ -n "$TL_SRC" ] && [ "$(printf '%s\n' "$TL_SRC" | cut -f 1-10)" = "$F_SRC" ]; then
  pass "both flags: columns 1-10 equal the --with-language run, in order"
else
  fail "both flags columns 1-10" "differ from the --with-language run"
fi
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
