# shellcheck shell=bash
# TL3 seam body for stop-confirm-plan-guard.js (Stop).
# Sourced by ../TL3-hook-stop-confirm-plan-guard.sh after helpers.sh.

echo ""
echo "=== TL3: stop-confirm-plan-guard.js Stop real invocation (marker consumed) ==="

SCP_SID="e4a4a300-0000-0000-0000-000000000004"
SCP_BASE="$(make_tmp_base)"
trap 'rm -rf "$SCP_BASE"' EXIT

SCP_REPO="$SCP_BASE/repo"
SCP_WORKFLOW_DIR="$SCP_BASE/workflow"
SCP_PLANS_DIR="$SCP_BASE/plans"
mkdir -p "$SCP_REPO/.claude" "$SCP_WORKFLOW_DIR" "$SCP_PLANS_DIR"

git -C "$SCP_REPO" init -q
git -C "$SCP_REPO" config user.email "test@example.com"
git -C "$SCP_REPO" config user.name "Test"

HOOK_JS="$(node_path "$SCRIPT_CHECKOUT_ROOT/hooks/stop-confirm-plan-guard.js")"
# shellcheck source=tests/lib/tl3-claude.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/tl3-claude.sh"

# Minimal settings.json: only the Stop hook; no disableBypassPermissionsMode.
cat > "$SCP_REPO/.claude/settings.json" <<SETTINGS_EOF
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$HOOK_JS\"",
            "timeout": 10
          }
        ]
      }
    ]
  }
}
SETTINGS_EOF

# Pre-create a per-turn marker in WORKFLOW_STATE_DIR. readAndDeleteTurnMarkers()
# consumes any <sid>.confirm-plan-turn-*.json on Stop.
SCP_MARKER="$SCP_WORKFLOW_DIR/$SCP_SID.confirm-plan-turn-abcd1234.json"
cat > "$SCP_MARKER" <<'MARKER_EOF'
{"absPath":"/tmp/test-plan.md","suffix":"detail","ts":1234567890,"created_at":"2026-07-19T00:00:00.000Z"}
MARKER_EOF

# PRIMARY assert (before): marker exists.
if [ -f "$SCP_MARKER" ]; then
    pass "SCP-E0. turn marker present before Stop"
else
    fail "SCP-E0. turn marker fixture $SCP_MARKER missing before run"
fi

# Prompt emits a plain "DONE"; the session has no workflow state, so no approval is awaited
# and the turn ends on the first Stop.
set +e
SCP_OUTPUT=$(
    cd "$SCP_REPO" &&
    unset CLAUDECODE &&
    WORKFLOW_STATE_DIR="$SCP_WORKFLOW_DIR" \
    WORKFLOW_PLANS_DIR="$SCP_PLANS_DIR" \
    tl3_claude --timeout 180 -- -p \
        'Output the exact text: DONE' \
        --session-id "$SCP_SID" \
        --dangerously-skip-permissions \
        --output-format text \
    2>&1
)
SCP_RC=$?
set -e

# PRIMARY assert (after): marker deleted by readAndDeleteTurnMarkers().
if [ ! -f "$SCP_MARKER" ]; then
    pass "SCP-E1. stop-confirm-plan-guard.js consumed (deleted) the turn marker"
else
    fail "SCP-E1. turn marker still present after Stop — hook did not fire. claude rc=$SCP_RC output: $SCP_OUTPUT"
fi

# TL3 gap: which approval is awaited and how the turn then ends (continue, notice, quiet) is not
# exercised by SCP-E1. tests/hooks/feature-2935-approval-stop*.js, -waiting*.js and -pending.js
# cover it with the hook as a process; continuation.sh covers one continue on a live session.

# Recording wrapper around the Stop hook for continuation.sh: it logs each call's verdict and the
# reply it judged, and passes stdin/stdout/stderr/exit through unchanged.
cat > "$SCP_BASE/hook-recorder.js" <<'WRAP_EOF'
const fs = require("fs");
const { spawnSync } = require("child_process");
const input = fs.readFileSync(0, "utf8");
// claude -p can fire Stop before the reply's assistant line reaches the transcript; wait
// (max 10s) for assistant text after the last user prompt so the verdict is on the reply.
const hasReply = (tp) => {
  let lines = [];
  try { lines = fs.readFileSync(tp, "utf8").split("\n").filter(Boolean); } catch (_) { return false; }
  for (let i = lines.length - 1; i >= 0; i--) {
    let e; try { e = JSON.parse(lines[i]); } catch (_) { continue; }
    const c = e && e.message && e.message.content;
    if (e.type === "user" && (typeof c === "string" || (Array.isArray(c) && c.some((x) => !x || x.type !== "tool_result")))) return false;
    if (e.type === "assistant" && Array.isArray(c) && c.some((x) => x && x.type === "text")) return true;
  }
  return false;
};
// The reply text the hook judged: every assistant text block after the last user prompt.
const replyText = (tp) => {
  let lines = [];
  try { lines = fs.readFileSync(tp, "utf8").split("\n").filter(Boolean); } catch (_) { return ""; }
  const parts = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    let e; try { e = JSON.parse(lines[i]); } catch (_) { continue; }
    const c = e && e.message && e.message.content;
    if (e.type === "user" && (typeof c === "string" || (Array.isArray(c) && c.some((x) => !x || x.type !== "tool_result")))) break;
    if (e.type === "assistant" && Array.isArray(c)) parts.unshift(c.filter((x) => x && x.type === "text").map((x) => x.text).join("\n"));
  }
  return parts.join("\n");
};
let reply = "";
try {
  const tp = JSON.parse(input).transcript_path;
  for (let n = 0; n < 100 && tp && !hasReply(tp); n++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  if (tp) reply = replyText(tp);
} catch (_) {}
const r = spawnSync(process.execPath, [process.env.SCP_HOOK_JS], { input, encoding: "utf8" });
let active = null;
try { active = JSON.parse(input).stop_hook_active === true; } catch (_) {}
const status = typeof r.status === "number" ? r.status : -1;
if (process.env.SCP_HOOK_LOG) {
  fs.appendFileSync(process.env.SCP_HOOK_LOG, JSON.stringify({ active, status, stdout: r.stdout || "", reply }) + "\n");
}
process.stdout.write(r.stdout || "");
process.stderr.write(r.stderr || "");
process.exit(status);
WRAP_EOF

# scp_log_field <log> <line-index> <field> -> the field of that recorded hook call ("" when absent).
scp_log_field() {
    node -e '
const [f, i, k] = process.argv.slice(1);
let v = "";
try {
  const rows = require("fs").readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const r = rows[Number(i)];
  if (r && k === "reason") { try { const o = JSON.parse(r.stdout || "{}"); v = o.decision === "block" ? String(o.reason || "") : ""; } catch (_) {} }
  else if (r) v = String(r[k]);
} catch (_) {}
process.stdout.write(v);
' "$(node_path "$1")" "$2" "$3"
}

# scp_assert_second_pass <label> <log> — the re-entered Stop (stop_hook_active true) passes silently.
scp_assert_second_pass() {
    local label="$1" log="$2" st act out
    st="$(scp_log_field "$log" 1 status)"
    act="$(scp_log_field "$log" 1 active)"
    out="$(scp_log_field "$log" 1 stdout)"
    if [[ "$act" == "true" && "$st" == "0" && -z "$out" ]]; then
        pass "$label"
    else
        fail "$label — active=$act status=$st stdout=$out"
    fi
}
