#!/usr/bin/env bash
# tests/bin/feature-2434-control-dir-form.sh
# Tests: bin/lib/safe-state-path.sh, bin/workflow-control-dir, hooks/workflow-state/state-io/control-dir.js
# Tags: TL2, scope:issue-specific, control-dir, safe-state-path, parity
# TL3 gap (what this test does NOT catch):
# - A real caller (review loop, ledger) sourcing the deployed ~/.claude copy of safe-state-path.sh
# - The stripped-install bash fallback (no resolver CLI): deliberately unpinned, open design question
# Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

command -v node >/dev/null 2>&1 || { echo "SKIP: node not available"; exit 77; }

WCD_CLI="$SCRIPT_CHECKOUT_ROOT/bin/workflow-control-dir"
SAFE_LIB="$SCRIPT_CHECKOUT_ROOT/bin/lib/safe-state-path.sh"
SID="aabbccdd-1111-2222-3333-444455556666"
RND="detail-plan-round-number.txt"
LEDGER="review-security-shared-concern-ledger.txt"

unset AGENTS_MAIN_ROOT CLAUDE_TRANSCRIPT_BASE_DIR 2>/dev/null || true
ROOT_TMP="$(make_tmp)"
trap 'rm -rf "$ROOT_TMP"' EXIT
cd "$ROOT_TMP" || exit 1

# new_fx — a fresh fixture root with its own HOME, workflow dir, plans dir and neutral CWD.
new_fx() {
  local d
  d="$(mktemp -d "$ROOT_TMP/fx.XXXXXX")" || return 1
  mkdir -p "$d/home" "$d/workflow-state" "$d/plans" "$d/cwd"
  printf '%s\n' "$d"
}

# fx_env <fx> — pin every state root to the fixture (run inside a subshell only).
fx_env() {
  cd "$1/cwd" || exit 99
  export HOME="$1/home"
  WORKFLOW_STATE_DIR="$(np "$1/workflow-state")"
  WORKFLOW_PLANS_DIR="$(np "$1/plans")"
  export WORKFLOW_STATE_DIR WORKFLOW_PLANS_DIR
}

# run_cli <fx> <sid> [args...] / run_sp <fx> <sid> [file] — stdout to <fx>/out, stderr to <fx>/err.
run_cli() {
  local fx="$1" sid="$2"
  shift 2
  ( fx_env "$fx"; node "$WCD_CLI" --session "$sid" "$@" > "$fx/out" 2> "$fx/err" )
}
run_sp() {
  local fx="$1"
  shift
  ( fx_env "$fx"; source "$SAFE_LIB"; sp_control_dir "$@" > "$fx/out" 2> "$fx/err" )
}

out_of() { tr -d '\r' < "$1/out"; }
ctl_of() { printf '%s\n' "$1/workflow-state/$SID.control"; }

check() { # <label> <got> <want>
  if [[ "$2" == "$3" ]]; then pass "$1"; else fail "$1" "want=$(printf '%q' "$3") got=$(printf '%q' "$2")"; fi
}

# listing <dir> — sorted "name cksum" of every regular file directly in <dir>.
listing() {
  local f
  [[ -d "$1" ]] || { echo "<no-dir>"; return 0; }
  for f in "$1"/* "$1"/.[!.]*; do
    [[ -f "$f" ]] || continue
    printf '%s %s\n' "${f##*/}" "$(cksum < "$f")"
  done | LC_ALL=C sort
}

# seed_plans <fx> — plans-dir files named like control files, left over from before the control dir.
seed_plans() {
  printf '3\n' > "$1/plans/$SID-$RND"
  printf 'C1 open ledger-line\n' > "$1/plans/$SID-$LEDGER"
}

# assert_plans_left_alone <label> <fx> — the leftover files keep their bytes; the control dir is real and empty.
assert_plans_left_alone() {
  check "$1:plans-round-kept" "$(cat "$2/plans/$SID-$RND" 2>/dev/null)" "3"
  check "$1:plans-ledger-kept" "$(cat "$2/plans/$SID-$LEDGER" 2>/dev/null)" "C1 open ledger-line"
  check "$1:control-dir-empty" "$(listing "$(ctl_of "$2")")" ""
}

case_begin "cli-dir-only-leaves-plans-files" "bin/workflow-control-dir"
FX="$(new_fx)"
seed_plans "$FX"
run_cli "$FX" "$SID" --for-write
check "cli-dir-only:rc" "$?" "0"
check "cli-dir-only:path" "$(np "$(out_of "$FX")")" "$(np "$(ctl_of "$FX")")"
assert_plans_left_alone "cli-dir-only" "$FX"
case_end

case_begin "sp-dir-only-leaves-plans-files" "bin/lib/safe-state-path.sh"
for DIR_STATE in fresh existing; do
  FX="$(new_fx)"
  seed_plans "$FX"
  [[ "$DIR_STATE" == fresh ]] || mkdir -p "$(ctl_of "$FX")"
  run_sp "$FX" "$SID"
  check "sp-dir-only-$DIR_STATE:rc" "$?" "0"
  check "sp-dir-only-$DIR_STATE:path" "$(np "$(out_of "$FX")")" "$(np "$(ctl_of "$FX")")"
  assert_plans_left_alone "sp-dir-only-$DIR_STATE" "$FX"
done
case_end

# The control dir cannot be resolved: a regular file holds its name.
case_begin "sp-unresolvable-control-dir-fails-closed" "bin/lib/safe-state-path.sh"
for FORM in dir file; do
  FX="$(new_fx)"
  seed_plans "$FX"
  printf 'occupied\n' > "$(ctl_of "$FX")"
  if [[ "$FORM" == dir ]]; then run_sp "$FX" "$SID"; else run_sp "$FX" "$SID" "$RND"; fi
  check "sp-unresolvable-$FORM:rc" "$?" "1"
  check "sp-unresolvable-$FORM:stdout-empty" "$(out_of "$FX")" ""
  check "sp-unresolvable-$FORM:occupying-file-kept" "$(cat "$(ctl_of "$FX")" 2>/dev/null)" "occupied"
  check "sp-unresolvable-$FORM:plans-kept" "$(cat "$FX/plans/$SID-$RND" 2>/dev/null)" "3"
done
case_end

# seed_variant <fx> <variant> — none | control | artifact | both.
seed_variant() {
  case "$2" in
    control) seed_plans "$1" ;;
    artifact) printf '# intent\n' > "$1/plans/$SID-intent.md" ;;
    both) seed_plans "$1"; printf '# intent\n' > "$1/plans/$SID-intent.md" ;;
  esac
}

case_begin "js-bash-parity-dir-form" "hooks/workflow-state/state-io/control-dir.js"
for V in none control artifact both; do
  FA="$(new_fx)"
  FB="$(new_fx)"
  seed_variant "$FA" "$V"
  seed_variant "$FB" "$V"
  PLANS_BEFORE="$(listing "$FB/plans")"
  run_cli "$FA" "$SID" --for-write
  RC_A=$?
  run_sp "$FB" "$SID"
  RC_B=$?
  check "parity:$V:rc-zero" "$RC_A" "0"
  check "parity:$V:rc-equal" "$RC_B" "$RC_A"
  REL_A="$(np "$(out_of "$FA")")"
  REL_B="$(np "$(out_of "$FB")")"
  check "parity:$V:path" "${REL_B#"$(np "$FB")"}" "${REL_A#"$(np "$FA")"}"
  check "parity:$V:path-shape" "${REL_A#"$(np "$FA")"}" "/workflow-state/$SID.control"
  check "parity:$V:js-control-dir-empty" "$(listing "$(ctl_of "$FA")")" ""
  check "parity:$V:bash-control-dir-empty" "$(listing "$(ctl_of "$FB")")" ""
  check "parity:$V:js-plans-unchanged" "$(listing "$FA/plans")" "$PLANS_BEFORE"
  check "parity:$V:bash-plans-unchanged" "$(listing "$FB/plans")" "$PLANS_BEFORE"
done
case_end

case_begin "sp-file-form-prints-path" "bin/lib/safe-state-path.sh"
for PLANS_STATE in absent present; do
  FX="$(new_fx)"
  [[ "$PLANS_STATE" == absent ]] || seed_plans "$FX"
  PLANS_BEFORE="$(listing "$FX/plans")"
  run_sp "$FX" "$SID" "$RND"
  check "sp-file-$PLANS_STATE:rc" "$?" "0"
  check "sp-file-$PLANS_STATE:path" "$(np "$(out_of "$FX")")" "$(np "$(ctl_of "$FX")/$RND")"
  if [[ -d "$(ctl_of "$FX")" && ! -h "$(ctl_of "$FX")" ]]; then pass "sp-file-$PLANS_STATE:dir-created"
  else fail "sp-file-$PLANS_STATE:dir-created" "control dir not created as a real directory"; fi
  check "sp-file-$PLANS_STATE:control-dir-empty" "$(listing "$(ctl_of "$FX")")" ""
  check "sp-file-$PLANS_STATE:plans-unchanged" "$(listing "$FX/plans")" "$PLANS_BEFORE"
done
case_end

case_begin "sp-file-form-invalid-token-rejected" "bin/lib/safe-state-path.sh"
for BAD in "../x" "a/b" ".hidden" ""; do
  FX="$(new_fx)"
  seed_plans "$FX"
  LBL="${BAD:-invalid-sid}"
  if [[ -z "$BAD" ]]; then run_sp "$FX" "../$SID"; else run_sp "$FX" "$SID" "$BAD"; fi
  check "sp-invalid:[$LBL]:rc" "$?" "2"
  check "sp-invalid:[$LBL]:stdout-empty" "$(out_of "$FX")" ""
  check "sp-invalid:[$LBL]:plans-untouched" "$(cat "$FX/plans/$SID-$RND" 2>/dev/null)" "3"
  check "sp-invalid:[$LBL]:no-control-dir" "$(listing "$(ctl_of "$FX")")" "<no-dir>"
done
case_end

echo ""
echo "feature-2434-control-dir-form: PASS=$PASS FAIL=$FAIL"
[[ "$FAIL" -eq 0 ]]
