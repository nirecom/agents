#!/usr/bin/env bash
# tests/hooks/feature-3197-notes-session-scripts.sh
# Tests: skills/worktree-end/scripts/capture-env.sh, skills/session-close/scripts/settle-alert-phase.sh
# Tags: scope:issue-specific, TL2, issue-3197, session-handover, worktree-notes, worktree-end, session-close, pwsh-not-required
#
# #3197: the bash readers of a `Session-ID:` line that may name a session-upstream.
# The other readers are in feature-3197-notes-session-owner.js.
# TL3 gap: a real /worktree-end and /session-close run by a session-downstream.
# Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
_ISOLATION_TMP_ROOT="$(make_tmp)"; readonly _ISOLATION_TMP_ROOT
harness_isolate "$_ISOLATION_TMP_ROOT"
trap 'rm -rf "$_ISOLATION_TMP_ROOT"' EXIT
export HOME="$_ISOLATION_TMP_ROOT/home" USERPROFILE="$_ISOLATION_TMP_ROOT/home"
export CLAUDE_CONFIG_DIR="$HOME/.claude" AGENTS_STATE_DIR="$HOME/.agents" CLAUDE_TRANSCRIPT_BASE_DIR="$_ISOLATION_TMP_ROOT/transcripts"
mkdir -p "$CLAUDE_CONFIG_DIR" "$CLAUDE_TRANSCRIPT_BASE_DIR"

CAPTURE="$SCRIPT_CHECKOUT_ROOT/skills/worktree-end/scripts/capture-env.sh"
SETTLE="$SCRIPT_CHECKOUT_ROOT/skills/session-close/scripts/settle-alert-phase.sh"
WT="$_ISOLATION_TMP_ROOT/wt"
mkdir -p "$WT"
harness_git_init "$WT"
git -C "${WT:?}" -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m base

sid() { printf 'b1000000-0000-4000-8000-%012d' "$1"; }

# captured_for <argument> <CLAUDE_CODE_SESSION_ID> — prints every session that got the environment file.
captured_for() {
  printf 'Session-ID: %s\n' "$(sid 3)" > "$WT/WORKTREE_NOTES.md"
  run_with_timeout 60 env CLAUDE_CODE_SESSION_ID="$2" PLANS_DIR="$WORKFLOW_PLANS_DIR" BOOTSTRAP_MODE=1 BOOTSTRAP_COMMIT_SHA=abc \
    bash "$CAPTURE" "$WT" o/r "$_ISOLATION_TMP_ROOT/backup" "$1" >&2 || echo "exit $?"
  local f
  for f in "$WORKFLOW_STATE_DIR"/*.control/final-report-env.json; do
    [ -f "$f" ] || continue
    basename "$(dirname "$f")" .control
    rm -f "$f"
  done
}

case_begin "capture-env-session-order" "skills/worktree-end/scripts/capture-env.sh"
assert_eq "$(captured_for "$(sid 1)" "$(sid 2)")" "$(sid 1)"
assert_eq "$(captured_for "" "$(sid 2)")" "$(sid 2)"
assert_eq "$(captured_for "" "")" "$(sid 3)"
case_end

# supervisor.js alert <sid>...            — gives each session a pending alert
# supervisor.js descend <sid> <ancestor>… — gives the session a state that names its ancestors
# supervisor.js phases <sid>...           — prints the alert phase of each
cat > "$_ISOLATION_TMP_ROOT/supervisor.js" <<'JS'
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const [root, op, ...sids] = process.argv.slice(2);
const load = (rel) => require(path.join(root, rel));
const shared = load("hooks/lib/supervisor-state-writer/shared.js");
const file = (sid) => shared.getStatePath(sid, { forWrite: true });
if (op === "alert") {
  for (const sid of sids) {
    const st = load("hooks/lib/supervisor-state-schema.js").createEmptyState(sid);
    st.alert.alert_phase = "pending";
    fs.mkdirSync(path.dirname(file(sid)), { recursive: true });
    shared.writeAtomic(file(sid), st);
  }
} else if (op === "descend") {
  const io = load("hooks/workflow-state/state-io");
  const [sid, ...ancestors] = sids;
  io.writeState(sid, Object.assign(io.createInitialState(sid, {}), {
    previous_session_ids: ancestors, first_session_id: ancestors[0], upstream_session_id: ancestors[ancestors.length - 1],
  }));
} else {
  process.stdout.write(sids.map((sid) => JSON.parse(fs.readFileSync(file(sid), "utf8")).alert.alert_phase).join(" "));
}
JS
supervisor() { node "$_ISOLATION_TMP_ROOT/supervisor.js" "$SCRIPT_CHECKOUT_ROOT" "$@"; }

supervisor alert "$(sid 11)" "$(sid 12)" "$(sid 13)" "$(sid 14)" "$(sid 21)" "$(sid 22)"
supervisor descend "$(sid 13)" "$(sid 11)" "$(sid 12)"
printf 'Session-ID: %s\n' "$(sid 12)" > "$_ISOLATION_TMP_ROOT/descendant-notes.md"
printf 'Session-ID: %s\n' "$(sid 21)" > "$_ISOLATION_TMP_ROOT/other-notes.md"

case_begin "settle-alerts-of-every-ancestor" "skills/session-close/scripts/settle-alert-phase.sh"
run_with_timeout 60 bash "$SETTLE" "$(sid 13)" "$_ISOLATION_TMP_ROOT/descendant-notes.md" >/dev/null
assert_eq "$?" "0"
assert_eq "$(supervisor phases "$(sid 13)" "$(sid 12)" "$(sid 11)")" "closed closed closed"
assert_eq "$(supervisor phases "$(sid 14)")" "pending"
case_end

case_begin "settle-alert-of-the-noted-session" "skills/session-close/scripts/settle-alert-phase.sh"
run_with_timeout 60 bash "$SETTLE" "$(sid 22)" "$_ISOLATION_TMP_ROOT/other-notes.md" >/dev/null
assert_eq "$(supervisor phases "$(sid 22)" "$(sid 21)")" "closed closed"
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
