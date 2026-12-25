# Tests: bin/resolve-accepted-tradeoffs-file
# Tags: codex, review, accepted-tradeoffs, scope:issue-specific
# Shared setup (no cases) for every tests/bin/feature-2154-accepted-tradeoffs-*.sh
# dispatcher: reporters, fixture isolation and the resolver helpers. The suite is
# split across several dispatchers for per-file test time (rules/coding/file-split.md
# test-time row); each loads tests/lib/harness.sh itself, then sources this file.

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
AGENTS_ROOT="$(cd "$TESTS_DIR/../.." && pwd)"
RESOLVER="$AGENTS_ROOT/bin/resolve-accepted-tradeoffs-file"
REVIEW_PLAN_CODEX="$AGENTS_ROOT/bin/review-plan-codex"
CASE_DIR="$TESTS_DIR/feature-2154-accepted-tradeoffs-fallback"

# The suite's own reporters (name-first assert_eq), replacing the harness's.
PASS=0
FAIL=0
SKIP=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }
skip() { echo "SKIP: $1"; SKIP=$((SKIP + 1)); }
assert_eq() {
  local name="$1" want="$2" got="$3"
  if [[ "$want" == "$got" ]]; then pass "$name"
  else echo "FAIL: $name — want=[$want] got=[$got]"; FAIL=$((FAIL + 1)); fi
}

# Fixture isolation: rules/test/fixture-isolation.md.
TMPROOT="$(mktemp -d)"
trap 'cd /; chmod -R u+rwX "$TMPROOT" 2>/dev/null; rm -rf "$TMPROOT"' EXIT
norm() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
TMPROOT="$(norm "$TMPROOT")"
export WORKFLOW_STATE_DIR="$TMPROOT/workflow-state"
export WORKFLOW_PLANS_DIR="$TMPROOT/workflow-plans"
mkdir -p "$WORKFLOW_STATE_DIR" "$WORKFLOW_PLANS_DIR"
unset CLAUDE_CODE_SESSION_ID
export HOME="$TMPROOT/home"
mkdir -p "$HOME"
# A reviewer run needs a repo; only the dispatchers that run one load codex-reviewer-fixture.sh.
if declare -F cxf_work_repo >/dev/null; then cxf_work_repo "$TMPROOT"; fi
cd "$TMPROOT" || exit 1

with_timeout() {
  if command -v timeout >/dev/null 2>&1; then timeout 90 "$@"; else perl -e 'alarm 90; exec @ARGV' -- "$@"; fi
}

# resolve <plans-dir> <sid> [suffixes...] → RES_OUT / RES_RC
resolve() {
  RES_OUT="$(with_timeout bash "$RESOLVER" "$@" 2>/dev/null)"
  RES_RC=$?
}

# make_plans <name> <suffix>... → prints the plans dir, one non-empty file per suffix
make_plans() {
  local name="$1"; shift
  local d="$TMPROOT/plans-$name"
  mkdir -p "$d"
  local s
  for s in "$@"; do printf '# %s\n\n## Accepted Tradeoffs\n\nkeep it\n' "$s" > "$d/SID-$s.md"; done
  printf '%s' "$d"
}

# A stage wrapper finds bin/ from its own path, so the stubs are reached only from a copy.
copy_stage_wrappers() { # <fake_script_checkout_root>
  local fake_script_checkout_root="$1" s
  for s in make-outline-plan make-detail-plan review-plan-security review-tests; do
    mkdir -p "$fake_script_checkout_root/skills/$s"
    cp -r "$AGENTS_ROOT/skills/$s/scripts" "$fake_script_checkout_root/skills/$s/scripts"
  done
}

# finish_results — the closing tally every dispatcher ends on; returns non-zero on any FAIL,
# and on a run with no PASS at all (a fragment that failed to load must not read as green).
finish_results() {
  [[ "$PASS" -gt 0 ]] || fail "no case passed — a fragment did not load or every case was skipped"
  echo ""
  echo "=== Results: $PASS passed, $FAIL failed, $SKIP skipped ==="
  [[ "$FAIL" -eq 0 ]]
}
