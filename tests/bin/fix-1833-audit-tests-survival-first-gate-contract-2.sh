#!/usr/bin/env bash
# tests/bin/fix-1833-audit-tests-survival-first-gate-contract-2.sh
# Tests: bin/audit-tests.sh, bin/audit-tests-common.sh, bin/lib/test-retire-predicate.sh
# Tags: TL2, audit-tests, retire, scope:issue-specific, split-group
# Retire survival-first filter: CWD independence (group c) and the output contract (group d).
# TL3 gap: real gh transport, the live cron, real-scale rename lookup (checked at USER_VERIFIED preflight).
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GROUP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/fix-1833-audit-tests-survival-first"
. "$AGENTS_ROOT/tests/lib/harness.sh" || exit 1

. "$GROUP_DIR/_lib.sh" || exit 1
at_require "$GROUP_DIR/_lib-verdict.sh"
. "$GROUP_DIR/_lib-verdict.sh"

case_begin "c-cwd-independence" "bin/audit-tests.sh"
at_require "$GROUP_DIR/group-c-cwd-independence.sh"
# shellcheck source=fix-1833-audit-tests-survival-first/group-c-cwd-independence.sh
. "$GROUP_DIR/group-c-cwd-independence.sh"
case_end

case_begin "d-output-contract" "bin/audit-tests.sh"
at_require "$GROUP_DIR/group-d-output-contract.sh"
# shellcheck source=fix-1833-audit-tests-survival-first/group-d-output-contract.sh
. "$GROUP_DIR/group-d-output-contract.sh"
case_end

at_finish
