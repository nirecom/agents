#!/usr/bin/env bash
# tests/bin/feature-2411-route-language-python.sh
# Tests: bin/lib/test-route-destination/language.sh
# Tags: TL2, bin, test-route, test-language-registry, scope:issue-specific, dup-group-keep:time-hard-limit
# Issue #2411: python queries with uv present — pytest tests are the destination, bash tests of
# the same source are not. Without uv: feature-2411-route-language-python-no-uv.sh.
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

UV_STUB_DIR="$(stub_dir "$TMPBASE/uv-stub" uv)"
PY_SRC=""; PY_TF=""; PY_SRC_RC=""; PY_TF_RC=""; UV_STUB_SEEN=""
if [ -n "$BASE_PATH" ]; then
  Q_PATH="$UV_STUB_DIR:$BASE_PATH"
  UV_STUB_SEEN="$(PATH="$Q_PATH" command -v uv)"
  run_q --sources "${PY_SRC_Q[@]}"; PY_SRC="$Q_OUT"; PY_SRC_RC="$Q_RC"
  run_q --test-file "${PY_TF_Q[@]}"; PY_TF="$Q_OUT"; PY_TF_RC="$Q_RC"
fi
Q_PATH=""

case_begin "python-query-appends-only-to-a-pytest-test" "bin/lib/test-route-destination/language.sh"
assert_eq "uv stub resolves=$UV_STUB_SEEN" "uv stub resolves=$UV_STUB_DIR/uv"
assert_eq "uv present: python queries rc=$PY_SRC_RC/$PY_TF_RC" "uv present: python queries rc=0/0"
expect "uv present: --sources src/pa.py" "$(row "$PY_SRC" 0)" append exact "$T/test_pa.py,$T/test_pa2.py"
expect "uv present: --test-file $T/test_pa.py" "$(row "$PY_TF" 0)" append exact "$T/test_pa2.py"
expect "uv present: --sources src/pb.py" "$(row "$PY_SRC" 1)" append exact "$T/test_pb.py"
case_end

case_begin "python-query-with-only-bash-tests-is-new" "bin/lib/test-route-destination/language.sh"
expect "uv present: --test-file $T/test_pb.py" "$(row "$PY_TF" 1)" new no-candidate "-"
expect "uv present: --sources src/pc.py" "$(row "$PY_SRC" 2)" new no-candidate "-"
expect "uv present: --test-file $T/pc.sh" "$(row "$PY_TF" 2)" new no-candidate "-"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
