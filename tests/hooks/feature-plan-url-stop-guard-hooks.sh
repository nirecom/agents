#!/usr/bin/env bash
# tests/hooks/feature-plan-url-stop-guard-hooks.sh
# Tests: hooks/stop-confirm-plan-guard.js
# Tags: plan, hook, stop, confirm-plan, plan-url, plan-link, plan-sync, blob-url, fail-open, TL2, scope:common, path-leak, gate-duty, dup-group-keep:time-hard-limit
# Turn-end plan-link check of the confirm-plan Stop guard, second half: the local-path fallback,
# plan-sync off, unresolvable plans, block-once, layer order, GitLab / ssh destinations and the gate
# duty. Split from feature-plan-url-stop-guard.sh (units and the first hook groups) on the test-time
# HARD limit; both share feature-plan-url-stop-guard/setup.sh and hook-fixture.sh.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=../lib/plan-sync-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/plan-sync-fixture.sh"

# TL3 gap (hook-registration): the hook runs on synthetic stdin and hand-built transcripts.
# Real Stop dispatch and whether a plan-link block keeps a live session going are covered only
# for the local-path pass (tests/hooks/TL3-hook-stop-confirm-plan-guard/main.sh).
# Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration.

psf_setup || { fail "setup" "psf_setup failed"; exit 1; }
# psf_setup pins both dirs inside a function; the top-level re-export is the pin the
# isolation gate (bin/check-plans-dir-isolation.sh) sees, inherited by the sourced groups.
export WORKFLOW_STATE_DIR="$WORKFLOW_STATE_DIR" WORKFLOW_PLANS_DIR="$WORKFLOW_PLANS_DIR"
trap psf_cleanup EXIT
# shellcheck source=feature-plan-url-stop-guard/setup.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-plan-url-stop-guard/setup.sh"
# A statically resolvable path, so the isolation gate sees hook-fixture.sh inherit the pin above.
# shellcheck source=feature-plan-url-stop-guard/hook-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-plan-url-stop-guard/hook-fixture.sh"

case_begin "hook-no-url-needs-local-path" "hooks/stop-confirm-plan-guard.js"
upg_case "N1 no record, not at the destination, file URI in the reply — allow" "$SID_LOCAL" intent \
  '[U("go"), A(T("Plan: " + uri("intent")))]' allow -
upg_case "N2 no record, not at the destination, neither in the reply — plan-link block" "$SID_LOCAL" intent \
  '[U("go"), A(T("The intent plan is written."))]' block "$PL_PREFIX"
upg_case "N3 host-mismatch record, native local path in the reply — allow" "$SID_MISMATCH" intent \
  '[U("go"), A(T("Plan: " + nat("intent")))]' allow -
upg_case "N4 host-mismatch record, neither in the reply — plan-link block" "$SID_MISMATCH" intent \
  '[U("go"), A(T("The intent plan is written."))]' block "$PL_PREFIX"
upg_case "N5 no-project-host record, forward-slash local path in the reply — allow" "$SID_NOHOST" intent \
  '[U("go"), A(T("Plan: " + fwd("intent")))]' allow -
upg_case "N6 no-project-host record, neither in the reply — plan-link block" "$SID_NOHOST" intent \
  '[U("go"), A(T("The intent plan is written."))]' block "$PL_PREFIX"
upg_case "N7 match record, local content differs from the destination, local path in the reply — allow" "$SID_STALE" intent \
  '[U("go"), A(T("Plan: " + fwd("intent")))]' allow -
upg_case "N8 match record, local content differs from the destination, only a blob URL in the reply — plan-link block" "$SID_STALE" intent \
  '[U("go"), A(T("Plan: " + url("intent")))]' block "$PL_PREFIX"
case_end

case_begin "hook-plan-sync-off-path-forms" "hooks/stop-confirm-plan-guard.js"
UPG_PLANS="$PLANS_HOME" UPG_REMOTE="" UPG_HOME="$UPG_HOME_DIR" upg_case "F1 plan-sync off, absolute plans-dir path in the reply — allow" \
  "$SID_OFF" intent '[U("go"), A(T("Plan: " + nat("intent")))]' allow -
UPG_PLANS="$PLANS_HOME" UPG_REMOTE="" UPG_HOME="$UPG_HOME_DIR" upg_case "F2 plan-sync off, forward-slash form in the reply — allow" \
  "$SID_OFF" intent '[U("go"), A(T("Plan: " + fwd("intent")))]' allow -
UPG_PLANS="$PLANS_HOME" UPG_REMOTE="" UPG_HOME="$UPG_HOME_DIR" upg_case "F3 plan-sync off, ~ form in the reply — allow" \
  "$SID_OFF" intent '[U("go"), A(T("Plan: " + tilde("intent")))]' allow -
UPG_PLANS="$PLANS_HOME" UPG_REMOTE="" UPG_HOME="$UPG_HOME_DIR" upg_case "F4 plan-sync off, file URI in the reply — allow" \
  "$SID_OFF" intent '[U("go"), A(T("Open " + uri("intent") + " please"))]' allow -
UPG_PLANS="$PLANS_HOME" UPG_REMOTE="" UPG_HOME="$UPG_HOME_DIR" upg_case "F5 plan-sync off, neither in the reply — plan-link block" \
  "$SID_OFF" intent '[U("go"), A(T("The intent plan is written."))]' block "$PL_PREFIX"
case_end

case_begin "hook-mismatch-record-at-destination" "hooks/stop-confirm-plan-guard.js"
upg_case "M1 host-mismatch record, identical file at the destination, only the blob URL in the reply — plan-link block" \
  "$SID_MISMATCH_PUB" intent '[U("go"), A(T("Plan: " + url("intent")))]' block "$PL_PREFIX"
upg_case "M2 host-mismatch record, identical file at the destination, local path in the reply — allow" \
  "$SID_MISMATCH_PUB" intent '[U("go"), A(T("Plan: " + nat("intent")))]' allow -
case_end

case_begin "hook-confirm-no-url" "hooks/stop-confirm-plan-guard.js"
upg_case "K1 no marker, CONFIRM_INTENT + follow-up, no URL exists, local path in the reply — allow" "$SID_LOCAL" - \
  '[U("ok"), A(T("Intent: " + nat("intent")), C("intent"), S("make-outline-plan"))]' allow -
upg_case "K2 no marker, CONFIRM_INTENT + follow-up, no URL exists, neither in the reply — not evaluated at Stop (allow)" "$SID_LOCAL" - \
  '[U("ok"), A(T("Confirmed."), C("intent"), S("make-outline-plan"))]' allow -
case_end

case_begin "hook-unresolvable-plan-passes" "hooks/stop-confirm-plan-guard.js"
upg_case "A1 marker intent, plan file absent, nothing in the reply — allow" "$SID_ABSENT" intent \
  '[U("go"), A(T("The intent plan is written."))]' allow -
upg_case "A2 no marker, CONFIRM_OUTLINE + follow-up, outline file absent — allow" "$SID_LOCAL" - \
  '[U("ok"), A(T("Confirmed."), C("outline"), S("make-detail-plan"))]' allow -
UPG_HOOK_PLANS="relative-plans" upg_case "A3 plans dir cannot be resolved (non-absolute), marker, nothing in the reply — no block, notice names intent" \
  "$SID_LOCAL" intent '[U("go"), A(T("The intent plan is written."))]' notice intent
case_end

case_begin "hook-blocks-once" "hooks/stop-confirm-plan-guard.js"
upg_case "H10 stop_hook_active, marker, no URL — allow" "$SID_PUB" intent \
  '[U("go"), A(T("The intent plan is written."))]' allow - ',"stop_hook_active":true'
upg_case "B1 first Stop, marker, no URL exists and no local path — plan-link block" "$SID_LOCAL" intent \
  '[U("go"), A(T("The intent plan is written."))]' block "$PL_PREFIX"
if [ "$UPG_MARKERS_LEFT" -eq 0 ]; then pass "B1 — the blocking Stop consumed the turn marker"
else fail "B1 — the blocking Stop consumed the turn marker" "left=$UPG_MARKERS_LEFT"; fi
upg_case "B2 second Stop of that turn (stop_hook_active), reply unchanged — allow" "$SID_LOCAL" - \
  '[U("go"), A(T("The intent plan is written."))]' allow - ',"stop_hook_active":true'
upg_case "B3 CONFIRM_INTENT turn, second Stop (stop_hook_active), no URL in the reply — allow" "$SID_PUB" - \
  '[U("ok"), A(T("Confirmed."), C("intent"), S("make-outline-plan"))]' allow - ',"stop_hook_active":true'
case_end

case_begin "hook-layer-order" "hooks/stop-confirm-plan-guard.js"
upg_case "H11 marker + another plan's local path, no URL — plan-link block (a local path is not refused by itself)" "$SID_PUB" intent \
  '[U("go"), A(T("see " + fwdOf(PLANS) + "/x-intent.md"))]' block "$PL_PREFIX"
upg_case "H12 no marker, CONFIRM_OUTLINE without follow-up, no URL — Layer 2 reason wins" "$SID_PUB" - \
  '[U("ok"), A(T("Confirmed."), C("outline"))]' block "$L2_FOLLOWUP_PREFIX"
case_end

case_begin "hook-gitlab-destination" "hooks/stop-confirm-plan-guard.js"
UPG_PLANS="$PLANS_GL" UPG_REMOTE="$PSF_ORIGIN_GL" UPG_BLOB_BASE="$UPG_BLOB_GL" upg_case "G1 GitLab destination, its /-/blob/main/ URL in the reply — allow" \
  "$SID_GL" intent '[U("go"), A(T("Plan: " + url("intent")))]' allow -
UPG_PLANS="$PLANS_GL" UPG_REMOTE="$PSF_ORIGIN_GL" UPG_BLOB_BASE="$UPG_BLOB_GL" upg_case "G2 GitLab destination, reply holds only the local path — plan-link block" \
  "$SID_GL" intent '[U("go"), A(T("Plan: " + nat("intent")))]' block "$PL_PREFIX"
UPG_PLANS="$PLANS_GL" UPG_REMOTE="$PSF_ORIGIN_GL" UPG_BLOB_BASE="$UPG_BLOB_GL" upg_case "G3 GitLab destination, a URL without the /-/ segment — plan-link block" \
  "$SID_GL" intent '[U("go"), A(T("Plan: " + url("intent").replace("/-/blob/", "/blob/")))]' block "$PL_PREFIX"
case_end

case_begin "hook-ssh-github-destination" "hooks/stop-confirm-plan-guard.js"
UPG_PLANS="$PLANS_SG" UPG_REMOTE="$UPG_ORIGIN_SSH_GH" upg_case "S1 ssh.github.com destination, github.com blob URL in the reply — allow" \
  "$SID_SG" intent '[U("go"), A(T("Plan: " + url("intent")))]' allow -
UPG_PLANS="$PLANS_SG" UPG_REMOTE="$UPG_ORIGIN_SSH_GH" upg_case "S2 ssh.github.com destination, reply holds only the local path — plan-link block" \
  "$SID_SG" intent '[U("go"), A(T("Plan: " + nat("intent")))]' block "$PL_PREFIX"
UPG_PLANS="$PLANS_SG" UPG_REMOTE="$UPG_ORIGIN_SSH_GH" upg_case "S3 ssh.github.com destination, a URL on the ssh host name — plan-link block" \
  "$SID_SG" intent '[U("go"), A(T("Plan: " + url("intent").replace("github.com", "ssh.github.com")))]' block "$PL_PREFIX"
case_end

case_begin "hook-gate-duty" "hooks/stop-confirm-plan-guard.js"
. "$SUB_DIR/hook-gate-duty.sh"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
