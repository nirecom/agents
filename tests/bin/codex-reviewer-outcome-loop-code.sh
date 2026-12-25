#!/usr/bin/env bash
# Tests: bin/lib/codex-reviewer.sh
# Tags: TL2, scope:common, codex-reviewer, codex, mcp-fs, codex-review-loop, security-code, cc-fallback, exit-3, review-baseline, issue-2929, pwsh-not-required
#
# The security-code half of codex-reviewer-outcome-loop.sh: a code review whose reads failed is exit 3
# and leaves the version ref, the rounds, the shared ledger and the Dropped record as they were.
# TL3 gap (what this test does NOT catch):
# - the review-code-security skill acting on exit 3 (a real session starting the scanner agent)
# Closest-to-action mitigation: none — no bin/check-verification-gate.sh category covers codex; TL3-codex-reviewer-mcp-fs.sh runs a real one.
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh"
CXF_TMP="$(make_tmp)"
readonly CXF_TMP
trap 'cd / 2>/dev/null; rm -rf "$CXF_TMP"' EXIT
harness_isolate "$CXF_TMP/iso"
# shellcheck source=tests/lib/codex-reviewer-fixture.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture.sh"
cxf_isolate
# shellcheck source=tests/lib/codex-reviewer-fixture/callers.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture/callers.sh"
cd "$CXF_REPO" || exit 1
# shellcheck source=tests/lib/codex-reviewer-fixture/loop.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture/loop.sh"

case_begin "an-unusable-code-review-changes-no-record" "bin/lib/codex-reviewer.sh"
cxf_unusable security-code
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
