#!/usr/bin/env bash
# tests/hooks/feature-2501-run-tests-unrunnable-accept-reject.sh
# Tests: hooks/workflow-mark/run-tests-accept-handler.js
# Tags: TL2, hooks, workflow-mark, run-tests, sentinel, unrunnable, escape-hatch, security, accept-sentinel, dup-group-keep:time-hard-limit, scope:issue-specific
# The reject paths of the UNRUNNABLE escape hatch (#2501 D5-7), split from
# feature-2501-run-tests-unrunnable-accept.sh for its run time; helpers: that file's _lib.sh.
# Real PostToolUse payloads drive the real workflow-run-tests.js and workflow-mark.js hooks.
# TL3 gap: the settings.json ask prompt for the sentinel is checked by
# tests/install/feature-2280-settings-deny-anchor.sh, not by a live session.
set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

command -v node >/dev/null 2>&1 || { echo "SKIP: node not on PATH"; exit 77; }

T="$(make_tmp)"
readonly T
trap 'rm -rf "$T"' EXIT
harness_isolate "$T/iso"
mkdir -p "$T/transcripts"
export CLAUDE_TRANSCRIPT_BASE_DIR="$T/transcripts"

# shellcheck source=feature-2501-run-tests-unrunnable-accept/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-2501-run-tests-unrunnable-accept/_lib.sh"
# shellcheck source=feature-2501-run-tests-unrunnable-accept-reject/reject.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-2501-run-tests-unrunnable-accept-reject/reject.sh"

echo ""
echo "Results: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
[ "$FAIL" -eq 0 ]
