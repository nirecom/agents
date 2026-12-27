#!/bin/bash
# Tests: bin/review-code-codex, bin/resolve-merge-base.sh, skills/review-code-security/scripts/run-quality-gates.sh
# Tags: codex, review, truncation, priority, path-ordering, budget, merge-base, scope:common, pwsh-not-required, TL2
# Issues #1976 / #1750 / #3337 — the P-series: which files a diff over the budget still gets reviewed.
# Fixtures + helpers: feature-review-code-codex/_lib.sh and path-priority/helpers.sh.
set -euo pipefail

AGENTS_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh"
. "$AGENTS_ROOT/tests/bin/feature-review-code-codex/_lib.sh"

case_begin "path-priority" "bin/review-code-codex"
. "$AGENTS_ROOT/tests/bin/feature-review-code-codex/path-priority.sh"
case_end

rcc_finish
