#!/usr/bin/env bash
# tests/bin/fix-1833-audit-tests-survival-first-cli-predicate-1.sh
# Tests: bin/audit-tests.sh, bin/audit-tests-common.sh, bin/lib/test-retire-predicate.sh
# Tags: TL2, audit-tests, retire, scope:issue-specific, split-group
# Retire survival-first filter: CLI errors (group h) and injection (group i).
# TL3 gap: real gh transport, the live cron, real-scale rename lookup (checked at USER_VERIFIED preflight).
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GROUP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/fix-1833-audit-tests-survival-first"
. "$AGENTS_ROOT/tests/lib/harness.sh" || exit 1

. "$GROUP_DIR/_lib.sh" || exit 1
at_require "$GROUP_DIR/_lib-verdict.sh"
. "$GROUP_DIR/_lib-verdict.sh"

case_begin "h-cli-errors" "bin/audit-tests.sh"
at_require "$GROUP_DIR/group-h-cli-errors.sh"
# shellcheck source=fix-1833-audit-tests-survival-first/group-h-cli-errors.sh
. "$GROUP_DIR/group-h-cli-errors.sh"
case_end

case_begin "i-injection" "bin/audit-tests.sh"
at_require "$GROUP_DIR/group-i-injection.sh"
# shellcheck source=fix-1833-audit-tests-survival-first/group-i-injection.sh
. "$GROUP_DIR/group-i-injection.sh"
case_end

at_finish
