# shellcheck shell=bash
# Shared preamble of the turn-end plan-link check suites: fixture paths, the unit driver runner and
# the PASS|/FAIL| reporter. Sourced by ../feature-plan-url-stop-guard.sh and
# ../feature-plan-url-stop-guard-hooks.sh after their top-level psf_setup and directory pins.

unset PLAN_LANG DOCS_LANG_PUBLIC DOCS_LANG_PRIVATE 2>/dev/null || true
printf 'PLAN_LANG=english\n' > "$AGENTS_MAIN_ROOT/.env"
STOP_HOOK="$(psf_np "$SCRIPT_CHECKOUT_ROOT/hooks/stop-confirm-plan-guard.js")"
SUB_DIR="$SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-plan-url-stop-guard"
export TC_LIB UPG_DRIVER
TC_LIB="$(psf_np "$SCRIPT_CHECKOUT_ROOT/hooks/lib/plan-link-turn-check.js")"
UPG_DRIVER="$(psf_np "$SUB_DIR/unit-driver.js")"
PL_PREFIX='[confirm-plan] plan-link:'
L2_FOLLOWUP_PREFIX='[confirm-plan] Layer 2/follow-up:'
UPG_BLOB="https://github.com/test-owner/test-repo/blob/main"
UPG_BLOB_GL="https://gitlab.com/test-group/test-project/-/blob/main"
UPG_PROSE='This artifact body is written entirely in English prose here.'
PLANS="$WORKFLOW_PLANS_DIR"
TDIR="$PSF_ROOT/transcripts"
UPG_HOME_DIR="$PSF_ROOT/home dir"
mkdir -p "$UPG_HOME_DIR"
UPG_JS_HELPERS='const { path, U, R, RT, RTE, UMETA, UCOMPACT, A, T, B, S, C, W, fwdOf, uriOf, runUnit } = require(process.env.UPG_DRIVER); '

# tc_node <js> — runs <js> inside runUnit (tc, ok, show, isBlock in scope); PASS|/FAIL| lines out.
# The home directory is the fixture's, so a "~" path form never names a real one.
tc_node() {
  local js
  printf -v js '%srunUnit(({ tc, ok, show, isBlock }) => {\n%s\n});' "$UPG_JS_HELPERS" "$1"
  HOME="$UPG_HOME_DIR" USERPROFILE="$UPG_HOME_DIR" \
    psf_timeout 60 node -e "$js" 2>&1 || printf 'FAIL|node driver|exit=%s\n' "$?"
}

tc_report() {
  local line rest name
  [ -z "$1" ] && { fail "driver produced no assertions"; return; }
  while IFS= read -r line; do
    [ -z "$line" ] && continue
    rest="${line#*|}"; name="${rest%%|*}"
    case "$line" in
      PASS\|*) pass "$name" ;;
      FAIL\|*) fail "$name" "${rest#*|}" ;;
      *) fail "unparsed driver line" "$line" ;;
    esac
  done <<< "$1"
}
