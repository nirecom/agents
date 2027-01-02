#!/usr/bin/env bash
# tests/skills/feat-1912-verdict-criterion-drift.sh
# Tests: skills/_shared/issue-verdict-cascade.md
# Tags: issue-create, verdict, cascade, same-fix, ssot, drift, scope:issue-specific, pwsh-not-required, TL2
# TL3 gap (what this test does NOT catch):
# - Whether a real reviewer / survey subagent DECIDES by the cascade (reach, not obedience; #1912 accepted it).
# - Whether the deployed $HOME/.claude copy matches this worktree copy.
# Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via
# bin/check-verification-gate.sh category: skill-orchestration.

# The properties of the IC-C1 criterion. How the cascade reaches the reviewer and agrees with the js
# constants: tests/bin/feature-3342-issue-review.js.
set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
node_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

WORK="$(mktemp -d)"; readonly WORK
trap 'rm -rf "$WORK"' EXIT
# The section below runs as a subprocess and inherits this pin.
harness_isolate "$WORK/iso"
RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"

SECTION_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/feat-1912-verdict-criterion-drift"
# shellcheck source=tests/lib/section-runner.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/section-runner.sh"

case_begin "section-icc1-semantics" "skills/_shared/issue-verdict-cascade.md"
run_section "icc1-semantics.sh" 120
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
