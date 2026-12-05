#!/usr/bin/env bash
# tests/bin/feature-2411-route-language-columns-compat-test-file.sh
# Tests: bin/find-tests-for-source.sh
# Tags: TL2, bin, test-route, test-language-registry, scope:issue-specific, dup-group-keep:time-hard-limit
# Issue #2411: --with-language leaves columns 1-8 of the --test-file form unchanged. The
# --sources form is in feature-2411-route-language-columns-compat.sh.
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

run_q --test-file "${TF_Q[@]}"; N_TF="$Q_OUT"
Q_WITH=1
run_q --test-file "${TF_Q[@]}"; F_TF="$Q_OUT"; F_TF_RC="$Q_RC"
Q_WITH=0

case_begin "columns-one-to-eight-ignore-the-flag" "bin/find-tests-for-source.sh"
assert_eq "--test-file rc=$F_TF_RC" "--test-file rc=0"
if [ -n "$F_TF" ] && [ "$(printf '%s\n' "$F_TF" | cut -f 1-8)" = "$N_TF" ]; then
  pass "--test-file: columns 1-8 equal the run without the flag"
else
  fail "--test-file columns 1-8" "differ from the run without the flag"
fi
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
