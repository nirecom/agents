#!/usr/bin/env bash
# tests/bin/fix-1833-audit-tests-survival-first-scan.sh
# Tests: bin/audit-tests.sh, bin/audit-tests-common.sh, bin/lib/test-retire-predicate.sh
# Tags: TL2, audit-tests, retire, scope:issue-specific, split-group
# Retire survival-first filter: scan range (group e), zero results (group f), end-to-end scale (group g).
# TL3 gap: real gh transport, the live cron, real-scale rename lookup (checked at USER_VERIFIED preflight).
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GROUP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/fix-1833-audit-tests-survival-first"
. "$AGENTS_ROOT/tests/lib/harness.sh" || exit 1

. "$GROUP_DIR/_lib.sh" || exit 1
at_require "$GROUP_DIR/_lib-verdict.sh"
. "$GROUP_DIR/_lib-verdict.sh"

case_begin "e-scan-range" "bin/audit-tests.sh"
at_require "$GROUP_DIR/group-e-scan-range.sh"
# shellcheck source=fix-1833-audit-tests-survival-first/group-e-scan-range.sh
. "$GROUP_DIR/group-e-scan-range.sh"
case_end

case_begin "f-zero-result" "bin/audit-tests.sh"
at_require "$GROUP_DIR/group-f-zero-result.sh"
# shellcheck source=fix-1833-audit-tests-survival-first/group-f-zero-result.sh
. "$GROUP_DIR/group-f-zero-result.sh"
case_end

case_begin "g-e2e-scale" "bin/audit-tests.sh"
at_require "$GROUP_DIR/group-g-e2e-scale.sh"
# shellcheck source=fix-1833-audit-tests-survival-first/group-g-e2e-scale.sh
. "$GROUP_DIR/group-g-e2e-scale.sh"
case_end

at_finish
