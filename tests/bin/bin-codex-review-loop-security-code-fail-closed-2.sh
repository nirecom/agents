#!/usr/bin/env bash
# tests/bin/bin-codex-review-loop-security-code-fail-closed-2.sh
# Tests: bin/run-codex-review-loop, bin/review-code-codex, bin/concern-ledger, bin/lib/concern-ledger.sh, bin/lib/codex-review-loop/format-params.sh, bin/lib/codex-review-loop/ref-kind-input.sh, agents/security-scanner.md
# Tags: concern-ledger, review-code, security-code, shared-ledger, exec-label, TL2, scope:common, pwsh-not-required, split-group
# Shared code-review ledger chain: the sibling format, the CLI layer, the session resolver.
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

case_begin "fail-closed-cli-and-resolver" "bin/run-codex-review-loop"
if [ -f "$SUITE_DIR/fail-closed-cli-and-resolver.sh" ]; then
    # shellcheck source=/dev/null
    . "$SUITE_DIR/fail-closed-cli-and-resolver.sh"
else
    fail "case file missing: bin-codex-review-loop-security-code/fail-closed-cli-and-resolver.sh"
fi
case_end

sc_finish
