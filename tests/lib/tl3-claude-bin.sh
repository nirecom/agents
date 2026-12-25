#!/usr/bin/env bash
# tests/lib/tl3-claude-bin.sh — stands in for the claude binary where product code starts it through CLAUDE_BIN
# (#3333): hands its arguments and stdin to tl3_claude, so that launch is recorded like every other TL3 launch.
# 160 s ends before the 170 s of bin/lib/review-threat-metrics/classify.js, so the transcript copy still runs.
set -euo pipefail

# shellcheck source=tests/lib/tl3-claude.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/tl3-claude.sh"
tl3_claude --pass-stdin --timeout 160 -- "$@"
