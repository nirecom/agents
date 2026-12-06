#!/usr/bin/env bash
# tests/bin/fix-1833-audit-tests-survival-first-regression-2.sh
# Tests: bin/audit-tests.sh, bin/audit-tests-common.sh, bin/lib/test-retire-predicate.sh
# Tags: TL2, audit-tests, retire, scope:issue-specific, split-group
# Retire survival-first filter: the sibling unit (group n) and marker-state extraction (group o).
# TL3 gap: real gh transport, the live cron, real-scale rename lookup (checked at USER_VERIFIED preflight).
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GROUP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/fix-1833-audit-tests-survival-first"
. "$AGENTS_ROOT/tests/lib/harness.sh" || exit 1

. "$GROUP_DIR/_lib.sh" || exit 1
at_require "$GROUP_DIR/_lib-verdict.sh"
. "$GROUP_DIR/_lib-verdict.sh"

case_begin "n-sibling-unit" "bin/audit-tests.sh"
at_require "$GROUP_DIR/group-n-sibling-unit.sh"
# shellcheck source=fix-1833-audit-tests-survival-first/group-n-sibling-unit.sh
. "$GROUP_DIR/group-n-sibling-unit.sh"
case_end

case_begin "o-marker-state-extraction" "bin/audit-tests.sh"
at_require "$GROUP_DIR/group-o-marker-state-extraction.sh"
# shellcheck source=fix-1833-audit-tests-survival-first/group-o-marker-state-extraction.sh
. "$GROUP_DIR/group-o-marker-state-extraction.sh"
case_end

at_finish
