#!/usr/bin/env bash
# tests/bin/bin-codex-review-loop-security-code-fail-closed-3.sh
# Tests: bin/run-codex-review-loop, bin/review-code-codex, bin/concern-ledger, bin/lib/concern-ledger.sh, bin/lib/codex-review-loop/format-params.sh, bin/lib/codex-review-loop/ref-kind-input.sh, agents/security-scanner.md
# Tags: concern-ledger, review-code, security-code, shared-ledger, exec-label, TL2, scope:common, pwsh-not-required, split-group
# Shared code-review ledger chain: the finalize and stage failure branches.
# TL3 gap: the real codex CLI wording, the SKILL.md text, the security-scanner
# subagent (replayed as its report). Mitigation: a manual /review-code-security run.
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SUITE_DIR="$(cd "$(dirname "$0")" && pwd)/bin-codex-review-loop-security-code"
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$AGENTS_ROOT/tests/lib/harness.sh" || exit 1

. "$SUITE_DIR/_lib.sh" || exit 1
sc_require "$SUITE_DIR/_fc-lib.sh"
. "$SUITE_DIR/_fc-lib.sh"
sc_require "$SUITE_DIR/_cfb-lib.sh"
. "$SUITE_DIR/_cfb-lib.sh"

case_begin "fail-closed-3" "bin/run-codex-review-loop"
if [ -f "$SUITE_DIR/chain-failure-branches.sh" ]; then
    # shellcheck source=/dev/null
    . "$SUITE_DIR/chain-failure-branches.sh"
else
    fail "case file missing: bin-codex-review-loop-security-code/chain-failure-branches.sh"
fi
case_end

sc_finish
