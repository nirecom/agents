#!/usr/bin/env bash
# fix-3229-preflight-merge-conditions.sh — #3229 D5: release preflight re-checks the merge conditions before any route.
# Tests: skills/get-release-approval/scripts/preflight-merge-conditions.sh, skills/get-release-approval/scripts/preflight.sh
# Tags: TL2, scope:issue-specific, fix-3229, preflight, release-phase, merge-conditions, fail-closed, decoy-checkout
# TL2: the real preflight.sh + preflight-merge-conditions.sh run from a decoy checkout (real bin/ and hooks/
# copied) whose route / forge / bugfix-signal / reproduction-evidence CLIs are logging stubs.
# The workflow state is real (isolated), so the bugfix signal is read as shipped.
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=../bin/feature-2527-release-phase/helpers.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2527-release-phase/helpers.sh"

# TL3 gap (not caught here): the skill reading PREFLIGHT=blocked and walking the user to
# `reproduction-evidence run` or the waiver dialog, a live gh label re-fetch, and the real PR-body read
# (tests/bin/fix-3229-reproduction-evidence.js covers check's PR-body semantics with a gh stub).
# category: skill-orchestration.

readonly T_ROOT="$(make_tmp)"
trap 'rm -rf "$T_ROOT"' EXIT
harness_isolate "$T_ROOT/iso"
unset CLAUDE_CODE_SESSION_ID CLAUDE_SESSION_ID CLAUDE_PROJECT_DIR RUN_TL4 AUTO_MERGE_PR
export CLAUDE_TRANSCRIPT_BASE_DIR="$T_ROOT/transcripts"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR"

# Decoy checkout: the scripts under test and real bin/ + hooks/, with the edge CLIs stubbed below.
DECOY="$T_ROOT/decoy"
mkdir -p "$DECOY/skills/get-release-approval"
cp -r "$SCRIPT_CHECKOUT_ROOT/bin" "$DECOY/bin"
cp -r "$SCRIPT_CHECKOUT_ROOT/hooks" "$DECOY/hooks"
cp -r "$SCRIPT_CHECKOUT_ROOT/skills/get-release-approval/scripts" "$DECOY/skills/get-release-approval/scripts"
PREFLIGHT_SH="$DECOY/skills/get-release-approval/scripts/preflight.sh"
MERGE_SH="$DECOY/skills/get-release-approval/scripts/preflight-merge-conditions.sh"
export PF_LOG="$T_ROOT/calls.log"

# mkstub <rel-path> <name> <js> — a bash/node polyglot: `bash f` re-execs node, `node f` runs the JS.
mkstub() {
  local f="$DECOY/$1"
  mkdir -p "$(dirname "$f")"
  printf '%s\n' '#!/usr/bin/env node' '":" //; exec node "$0" "$@"' \
    'const fs = require("fs"); const path = require("path"); const a = process.argv.slice(2);' \
    "fs.appendFileSync(process.env.PF_LOG, \"$2 \" + a.join(\" \") + \"\\n\");" \
    'const sidOf = () => a[a.indexOf("--session") + 1];' "$3" > "$f"
  chmod +x "$f"
}
mkstub bin/confirm-off confirm-off 'process.stdout.write("OFF\n");'
mkstub bin/check-verification-gate.sh verification-gate ''
mkstub bin/worktree-notes-triage.js notes-triage 'process.exit(0);'
mkstub bin/session-close-detect-route.js route 'process.stdout.write("ROUTE=" + (process.env.PF_ROUTE || "direct") + "\n");'
mkstub bin/workflow/release-channel release-channel 'process.stdout.write("CHANNEL=" + (process.env.PF_CHANNEL || "user-verified-dialog") + "\n");'
mkstub bin/workflow/pr-state pr-state 'process.stdout.write("PR_STATE=OPEN\nPR_NUMBER=42\nPR_MERGE_STATE=CLEAN\nPR_URL=https://github.com/example/repo/pull/42\n");'
mkstub bin/detect-forge-type detect-forge 'process.stdout.write("github\n");'
# PF_REFETCH: bugfix | not-bugfix | unknown (gh failed again, recorded) | crash (exit 1, nothing recorded).
REFETCH_JS='const v = process.env.PF_REFETCH || "unknown"; if (v === "crash") process.exit(1); require(path.join(__dirname, "..", "..", "hooks", "workflow-state", "state-io")).appendEvents(sidOf(), [{ kind: "step_annotation", step: "branching_complete", key: "bugfix_signal", value: v, provenance: "observed", origin: "fix-3229-stub" }]);'
mkstub bin/workflow/bugfix-signal bugfix-signal "$REFETCH_JS"
REPRO_JS='if (a[0] !== "check") process.exit(0); const rc = Number(process.env.PF_REPRO_RC || 0); if (rc !== 0) process.stderr.write(process.env.PF_REPRO_MSG || "reproduction-evidence: no record for the current code and no waiver\n"); process.exit(rc);'
mkstub bin/workflow/reproduction-evidence reproduction-evidence "$REPRO_JS"

export PF_REPRO_RC=0 PF_ROUTE=direct PF_CHANNEL=user-verified-dialog PF_REFETCH=unknown

PF_CWD="$T_ROOT/repo"
harness_git_init "$PF_CWD"
git -C "$PF_CWD" -c user.email=t@example.com -c user.name=T commit -q --allow-empty --no-verify -m init
PF_CWD_M="$(np "$PF_CWD")"
SEED_JS="$SCRIPT_CHECKOUT_ROOT/tests/lib/fix-3229-seed-state.js"

# seed <sid> <branch> <signal|-> — see tests/lib/fix-3229-seed-state.js.
seed() { node "$SEED_JS" "$1" "$2" "$3" "$PF_CWD_M" || echo "seed failed for $1" >&2; }

# pf <sid> — preflight stdout plus RC=<exit>; the call log restarts per run.
pf() {
  local out rc
  : > "$PF_LOG"
  out="$(cd "$PF_CWD" && run_with_timeout 120 bash "$PREFLIGHT_SH" --session "$1" --repo "$PF_CWD_M" 2>"$T_ROOT/pf.err")"
  rc=$?
  printf '%s\nRC=%s\n' "$out" "$rc"
}
calls() { grep -c "^$1 " "$PF_LOG" 2>/dev/null || true; }
blocked_like() { case "$1" in blocked|web_merge_blocked) echo blocked ;; *) echo "$1" ;; esac; }
atleast1() { [ "$1" -ge 1 ] 2>/dev/null && echo yes || echo no; }

case_begin "merge conditions: the new script exists and preflight calls it" "skills/get-release-approval/scripts/preflight-merge-conditions.sh"
check "preflight-merge-conditions.sh exists" "$([ -f "$MERGE_SH" ] && echo yes || echo no)" "yes"
check "preflight.sh references preflight-merge-conditions.sh" "$(atleast1 "$(grep -c 'preflight-merge-conditions' "$PREFLIGHT_SH")")" "yes"
case_end

case_begin "all conditions satisfied: preflight proceeds to the route verdict" "skills/get-release-approval/scripts/preflight.sh"
seed ok-bug fix/3229-ok bugfix
out="$(pf ok-bug)"
check "satisfied bugfix: exit 0" "$(field "$out" RC)" "0"
check "satisfied bugfix: PREFLIGHT ok" "$(field "$out" PREFLIGHT)" "ok"
check_contains "satisfied bugfix: the direct route reason" "$(field "$out" PREFLIGHT_REASON)" "delivery path direct"
check "satisfied bugfix: reproduction-evidence check consulted" "$(atleast1 "$(calls 'reproduction-evidence check')")" "yes"
check "satisfied bugfix: route reached" "$(atleast1 "$(calls route)")" "yes"
seed ok-plain feature/3229-plain not-bugfix
out="$(PF_REPRO_RC=1 pf ok-plain)"
check "not-bugfix: PREFLIGHT ok without evidence" "$(field "$out" PREFLIGHT)" "ok"
check "not-bugfix: no signal re-fetch" "$(calls bugfix-signal)" "0"
seed ok-pr fix/3229-okpr bugfix
out="$(PF_ROUTE=pull_request pf ok-pr)"
check "satisfied pull_request: PREFLIGHT ok" "$(field "$out" PREFLIGHT)" "ok"
check_contains "satisfied pull_request: PR reason" "$(field "$out" PREFLIGHT_REASON)" "PR #42 is open and mergeable"
case_end

case_begin "check 3: a bugfix session without evidence or waiver blocks with exactly the two exits" "skills/get-release-approval/scripts/preflight-merge-conditions.sh"
seed noev fix/3229-noev bugfix
out="$(PF_REPRO_RC=1 pf noev)"
reason="$(field "$out" PREFLIGHT_REASON)"
check "no evidence: PREFLIGHT blocked" "$(field "$out" PREFLIGHT)" "blocked"
check_contains "no evidence: exit (a) reproduction-evidence run" "$reason" "reproduction-evidence run"
check_contains "no evidence: exit (b) disclose" "$reason" "disclose"
check_not_contains "no evidence: no audit-test-debt exit" "$reason" "audit-test-debt"
check "no evidence: stopped before the route branch" "$(calls route)" "0"
seed feat-bug feature/3229-labelled bugfix
out="$(PF_REPRO_RC=1 pf feat-bug)"
check "feature branch + bugfix signal: blocked" "$(field "$out" PREFLIGHT)" "blocked"
# The PR body could not be read: check exits non-zero, preflight never passes it.
out="$(PF_REPRO_RC=1 PF_REPRO_MSG='reproduction-evidence: PR body could not be read' pf noev)"
check "PR body unreadable: blocked" "$(field "$out" PREFLIGHT)" "blocked"
case_end

case_begin "unknown signal: one re-fetch, still bugfix when it fails" "skills/get-release-approval/scripts/preflight-merge-conditions.sh"
seed unk-a feature/3229-unk unknown
out="$(PF_REFETCH=unknown PF_REPRO_RC=1 pf unk-a)"
check "unknown + re-fetch fails: blocked" "$(field "$out" PREFLIGHT)" "blocked"
check "unknown + re-fetch fails: bugfix-signal re-run once" "$(calls bugfix-signal)" "1"
check "unknown + re-fetch fails: stopped before the route branch" "$(calls route)" "0"
seed unk-b feature/3229-unk unknown
out="$(PF_REFETCH=unknown PF_REPRO_RC=0 pf unk-b)"
check "unknown + evidence present: proceeds" "$(field "$out" PREFLIGHT)" "ok"
seed unk-c feature/3229-unk unknown
out="$(PF_REFETCH=not-bugfix PF_REPRO_RC=1 pf unk-c)"
check "unknown + re-fetch says not-bugfix: proceeds" "$(field "$out" PREFLIGHT)" "ok"
check "unknown + re-fetch says not-bugfix: re-run once" "$(calls bugfix-signal)" "1"
seed none-a feature/3229-nosig -
out="$(PF_REFETCH=crash PF_REPRO_RC=1 pf none-a)"
check "no record + re-fetch crashes: blocked" "$(field "$out" PREFLIGHT)" "blocked"
case_end

# Rows: <name> | <route> | <channel> — a failing condition stops every route before it is resolved.
case_begin "the stop happens before the route branch on every route" "skills/get-release-approval/scripts/preflight.sh"
seed route fix/3229-route bugfix
while IFS='|' read -r name route channel; do
  [[ -z "$name" || "$name" =~ ^[[:space:]]*# ]] && continue
  name="${name//[[:space:]]/}"; route="${route//[[:space:]]/}"; channel="${channel//[[:space:]]/}"
  out="$(PF_ROUTE="$route" PF_CHANNEL="$channel" PF_REPRO_RC=1 pf route)"
  check "$name: exit 0" "$(field "$out" RC)" "0"
  check "$name: blocked (web-merge may carry the web_merge_ prefix)" "$(blocked_like "$(field "$out" PREFLIGHT)")" "blocked"
  check "$name: route CLI never reached" "$(calls route)" "0"
  check "$name: no PR number reported" "$(field "$out" PR_NUMBER)" ""
  check "$name: RUN_TL4 still the first line" "$(printf '%s\n' "$out" | sed -n 1p | cut -d= -f1)" "RUN_TL4"
done <<'TABLE'
direct     | direct       | user-verified-dialog
pullreq    | pull_request | user-verified-dialog
web-merge  | pull_request | web-merge
TABLE
case_end

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
exit "$FAIL"
