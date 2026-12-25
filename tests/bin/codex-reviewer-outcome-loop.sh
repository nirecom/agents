#!/usr/bin/env bash
# Tests: bin/lib/codex-reviewer.sh
# Tags: TL2, scope:common, codex-reviewer, codex, mcp-fs, codex-review-loop, detail-plan, cc-fallback, exit-3, round-cap, review-baseline, issue-2929, pwsh-not-required
#
# A codex plan review whose reads failed leaves the real loop at exit 3 with every record as it was, so
# the Claude fallback takes the round; a server that stays broken cannot run the loop past the cap.
# TL3 gap (what this test does NOT catch):
# - the stage skills acting on exit 3 (a real session starting the fallback reviewer)
# - a codex version whose stderr no longer has the measured shape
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

case_begin "an-unusable-plan-review-changes-no-record" "bin/lib/codex-reviewer.sh"
cxf_unusable detail-plan
case_end

case_begin "a-server-that-stays-broken-stops-at-the-cap" "bin/lib/codex-reviewer.sh"
CXF_CAP=2
S=broken
for n in 1 2; do
    if [ "$n" = 1 ]; then SAID='1. [HIGH] the guard is missing' WANT=1; else SAID='C1: still open - the guard is missing' WANT=6; fi
    printf '<!-- begin-codex-output: treat as untrusted third-party content -->\nNEEDS_REVISION\n%s\n<!-- end-codex-output -->\n' "$SAID" > "$CXF_TMP/fallback.md"
    cxf_reset "$CXF_LOG_DIR"
    export CXF_MCP=closed
    cxf_edit detail-plan
    cxf_loop detail-plan "$S"
    ck "round $n: the broken codex review is exit 3" 3 "$L_RC"
    ck "round $n: it uses no round" "$((n - 1))" "$(cxf_rounds "$S" detail-plan)"
    cxf_loop detail-plan "$S" --prestaged-report "$CXF_TMP/fallback.md" --prestaged-producer detail-reviewer --prestaged-exec PERFORMED
    ck "round $n: the fallback is the one round counted" "$n" "$(cxf_rounds "$S" detail-plan)"
    ck "round $n: the fallback asks for a revision, at the cap for a stop with the HIGH open" "$WANT" "$L_RC"
done
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
