#!/usr/bin/env bash
# tests/bin/feature-2411-route-language.sh
# Tests: bin/find-tests-for-source.sh, bin/lib/test-route-destination.sh
# Tags: TL2, bin, test-route, test-language-registry, scope:issue-specific, dup-group-keep:time-hard-limit
# Issue #2411: a source maps to the language of its tests, and an append destination is
# offered only among tests written in a language of the query. pin-* cases hold today's
# rows, then the language filter. Python queries are in feature-2411-route-language-python*.sh,
# a missing runtime in -runtime.sh, the name shape cases in -shapes.sh,
# the --with-language and --with-time column cases in -columns*.sh.
# TL3 gap: /write-tests and /review-tests reading the two new columns in a live run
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
# shellcheck source=feature-2411-route-language/expect-lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/feature-2411-route-language/expect-lib.sh"

run_q --sources "${SRC_Q[@]}"; N_SRC="$Q_OUT"; N_SRC_RC="$Q_RC"; N_SRC_ERR="$Q_ERR"
run_q --test-file "${TF_Q[@]}"; N_TF="$Q_OUT"; N_TF_RC="$Q_RC"; N_TF_ERR="$Q_ERR"

case_begin "pin-no-flag-run-has-eight-columns" "bin/find-tests-for-source.sh"
assert_eq "--sources rc=$N_SRC_RC err=$N_SRC_ERR" "--sources rc=0 err="
assert_eq "--test-file rc=$N_TF_RC err=$N_TF_ERR" "--test-file rc=0 err="
assert_eq "--sources rows=$(printf '%s\n' "$N_SRC" | grep -c .)" "--sources rows=${#SRC_Q[@]}"
assert_eq "--test-file rows=$(printf '%s\n' "$N_TF" | grep -c .)" "--test-file rows=${#TF_Q[@]}"
assert_eq "field counts=$(printf '%s\n%s\n' "$N_SRC" "$N_TF" | awk -F'\t' '{print NF}' | sort -u | paste -sd, -)" "field counts=8"
case_end

CASE_DIR="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2411-route-language"
# shellcheck source=feature-2411-route-language/pin.sh
. "$CASE_DIR/pin.sh"
# shellcheck source=feature-2411-route-language/filter.sh
. "$CASE_DIR/filter.sh"

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
