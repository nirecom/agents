#!/usr/bin/env bash
# Tests: bin/sweep-issues/close-batch.sh, bin/sweep-issues/close-actions.sh
# Tags: sweep, issues, approval, guard, user-block, scope:issue-specific, TL2, meta
# The write side of sweep-issues (#2708): which candidates may be written to, in which order, what
# reaches GitHub, and the state left behind. gh and `git ls-remote` are stubs; the guard, the
# scanner and the pipeline are the real files. The close helpers are real for close-batch.sh and
# recording stubs where the close functions are called one by one.
# TL3 gap (what this test does NOT catch):
# - gh rejecting a real edit or close, and the scanner reading the installed blocklist.
# - close-batch.sh being started from the SKILL.md procedure in a live session.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPDIR_BASE="$(make_tmp)"
readonly TMPDIR_BASE
trap 'chmod -R u+rwX "$TMPDIR_BASE" 2>/dev/null; rm -rf "$TMPDIR_BASE"' EXIT
harness_isolate "$TMPDIR_BASE/isolation"

export TEST_FIXTURE_GROUP=feature-2708-close-gate
GROUP_DIR="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2708-close-gate"
# shellcheck source=feature-2708-close-gate/_kit.sh
source "$GROUP_DIR/_kit.sh"

kit_repo "$(command -v git)"
kit_shadow
kit_stubs
mkdir -p "$TMPDIR_BASE/setup"
F2708_SCN="$MIXED_BASE/setup" node "$(np "$GROUP_DIR/scenarios.js")" "$SHADOW" "$REPO" "$MIXED_BASE/scn"
# scenarios.js runs the reported tests to get their hashes; only marks made by close-batch.sh may count.
rm -f "${REPO:?}/ran-off" "${REPO:?}/ran-on"
cp -R "$MIXED_BASE/scn/dryrun/store" "$MIXED_BASE/scn/dryrun/store-before"
close_batch dryrun --dry-run &
close_batches idle offmain step8a step8b parent swap merge metatarget content &

case_begin "close-actions-direct" "bin/sweep-issues/close-actions.sh"
. "$GROUP_DIR/close-actions-cases.sh"
case_end
wait

case_begin "zero-write" "bin/sweep-issues/close-batch.sh"
. "$GROUP_DIR/zero-write-cases.sh"
case_end

case_begin "step8-outcomes" "bin/sweep-issues/close-batch.sh"
. "$GROUP_DIR/step8-cases.sh"
case_end

case_begin "written-content" "bin/sweep-issues/close-batch.sh"
. "$GROUP_DIR/content-cases.sh"
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
