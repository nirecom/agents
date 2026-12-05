#!/usr/bin/env bash
# tests/bin/feature-2411-route-language-python-no-uv.sh
# Tests: bin/lib/test-route-destination/language.sh
# Tags: TL2, bin, test-route, test-language-registry, scope:issue-specific, dup-group-keep:time-hard-limit
# Issue #2411: python queries without uv are runtime-unavailable. With uv:
# feature-2411-route-language-python.sh.
# TL3 gap: see feature-2411-route-language.sh.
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
# shellcheck source=feature-2411-route-language/runtime-lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/feature-2411-route-language/runtime-lib.sh"

PYN_SRC=""; PYN_TF=""; PYN_SRC_RC=""; PYN_TF_RC=""; PYN_RAN=0
if [ -n "$BASE_PATH" ]; then
  Q_PATH="$BASE_PATH"
  run_q --sources "${PY_SRC_Q[@]}"; PYN_SRC="$Q_OUT"; PYN_SRC_RC="$Q_RC"
  run_q --test-file "${PY_TF_Q[@]}"; PYN_TF="$Q_OUT"; PYN_TF_RC="$Q_RC"
  PYN_RAN=1
fi
Q_PATH=""

case_begin "python-query-without-uv-is-runtime-unavailable" "bin/lib/test-route-destination/language.sh"
if [ "$PYN_RAN" -ne 1 ]; then
  fail "PATH of tool wrappers" "$BASE_PATH_ERR"
else
  assert_eq "no uv: python queries rc=$PYN_SRC_RC/$PYN_TF_RC" "no uv: python queries rc=0/0"
  expect "no uv: --sources src/pa.py" "$(row "$PYN_SRC" 0)" new runtime-unavailable "-"
  expect "no uv: --test-file $T/test_pa.py" "$(row "$PYN_TF" 0)" new runtime-unavailable "-"
  expect "no uv: --sources src/pb.py" "$(row "$PYN_SRC" 1)" new runtime-unavailable "-"
  expect "no uv: --test-file $T/test_pb.py" "$(row "$PYN_TF" 1)" new runtime-unavailable "-"
  expect "no uv: --sources src/pc.py" "$(row "$PYN_SRC" 2)" new runtime-unavailable "-"
  expect "no uv: --test-file $T/pc.sh" "$(row "$PYN_TF" 2)" new runtime-unavailable "-"
fi
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
