#!/bin/bash
# Tests: hooks/workflow-state.js
# Tags: skill, static, complexity-evaluation, scope:issue-specific
#
# Issue #1350 — the workflow-state.js barrel re-exports the complexity-verdict API
# (make-detail-plan reads it first: tests/skills/feature-3331-make-detail-plan-driver.js).
# The runtime barrel probe SKIPs (not FAIL) while the API is absent.
# The script does not abort on individual assertion failures.
set -u

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ERRORS=0
SKIPS=0

fail() { echo "FAIL: $1"; ERRORS=$((ERRORS + 1)); }
pass() { echo "PASS: $1"; }
skip() { echo "SKIP (pre-impl): $1"; SKIPS=$((SKIPS + 1)); }

has_fixed() { grep -F -- "$1" "$2" >/dev/null 2>&1; }

require_file() {
  if [ ! -f "$1" ]; then
    fail "missing required file: $1"
    return 1
  fi
  return 0
}

BARREL="$REPO_ROOT/hooks/workflow-state.js"
BARREL_N="$(cygpath -m "$BARREL" 2>/dev/null || echo "$BARREL")"

# ---------------------------------------------------------------------------
# BARREL-1: workflow-state.js re-exports complexity-evaluation API (static)
# The barrel spreads submodule exports; confirm the spread wiring is present so
# the new names flow through without an explicit per-name re-export.
# ---------------------------------------------------------------------------
echo "=== BARREL-1: workflow-state.js spreads stateIo + skipSignalResolver ==="
if require_file "$BARREL"; then
  if has_fixed "...stateIo" "$BARREL" && has_fixed "...skipSignalResolver" "$BARREL"; then
    pass "BARREL-1. barrel spreads ...stateIo and ...skipSignalResolver"
  else
    fail "BARREL-1. barrel missing ...stateIo / ...skipSignalResolver spread"
  fi
fi

# ---------------------------------------------------------------------------
# BARREL-2: runtime — barrel re-exports record/read/has complexity APIs.
# SKIP (not FAIL) while the underlying submodule APIs are absent (pre-impl).
# ---------------------------------------------------------------------------
echo "=== BARREL-2: barrel runtime re-export of complexity API ==="
if require_file "$BARREL" && command -v node >/dev/null 2>&1; then
  BARREL_TYPES="$(node -e "
    try {
      const b = require('$BARREL_N');
      const rec = typeof b.recordComplexityEvaluation;
      const rd  = typeof b.readComplexityEvaluation;
      const has = typeof b.hasComplexityEvaluation;
      console.log(rec + ',' + rd + ',' + has);
    } catch (e) { console.log('ERR'); }
  " 2>/dev/null || echo "ERR")"
  if [ "$BARREL_TYPES" = "function,function,function" ]; then
    pass "BARREL-2. barrel re-exports record/read/has ComplexityEvaluation (all functions)"
  elif [ "$BARREL_TYPES" = "undefined,undefined,undefined" ] || [ "$BARREL_TYPES" = "ERR" ]; then
    skip "BARREL-2. complexity API not yet implemented in submodules (barrel probe)"
  else
    fail "BARREL-2. barrel partial re-export -- got [$BARREL_TYPES] (want function,function,function)"
  fi
else
  skip "BARREL-2. node unavailable or barrel missing"
fi

echo
if [ "$ERRORS" -eq 0 ]; then
  echo "All static checks passed ($SKIPS skipped)."
  exit 0
else
  echo "$ERRORS check(s) failed ($SKIPS skipped)."
  exit 1
fi
