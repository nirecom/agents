#!/bin/bash
# tests/bin/feature-1071-tier3-session-close-worker.sh
# Tests: bin/worker-dispatch/workers/session-close-gate.js, hooks/lib/worker-dispatch-registry.js, bin/worker-dispatch/emit.js
# Tags: static, worker, worker-dispatch, session-close, gate-action, TL2, scope:issue-specific
# Session-close gate contract (#1071; #1643 moved it to bin/worker-dispatch/workers/session-close-gate.js,
# dispatched by session-close SC-4+SC-5 via skills/_shared/worker-dispatch.md). gate_action cases
# EXECUTE the decision functions; the output contract goes through the real renderer.
# TL3 gap: a real /session-close dispatch and real Stop-event sentinel ordering are not exercised;
# mitigated at WORKFLOW_USER_VERIFIED preflight (bin/check-verification-gate.sh: skill-orchestration).

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
nodepath() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi; }
WORKER_JS="${SCRIPT_CHECKOUT_ROOT}/bin/worker-dispatch/workers/session-close-gate.js"
REGISTRY_JS="${SCRIPT_CHECKOUT_ROOT}/hooks/lib/worker-dispatch-registry.js"
EMIT_JS="${SCRIPT_CHECKOUT_ROOT}/bin/worker-dispatch/emit.js"

DISPLAY_FIXTURE_JS="$(nodepath "$SCRIPT_CHECKOUT_ROOT")/tests/lib/verbatim-display-fixture.js"

. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPD="$(make_tmp)"
readonly TMPD
trap 'rm -rf "$TMPD"' EXIT
harness_isolate "$(nodepath "$TMPD")"

# ── Test 1: worker module exists ──────────────────────────────────────────────
test_worker_exists() {
    if [ -f "$WORKER_JS" ]; then
        pass "1: bin/worker-dispatch/workers/session-close-gate.js exists"
    else
        fail "1: bin/worker-dispatch/workers/session-close-gate.js missing"
    fi
}

# ── Test 2: output contract is the status/summary/artifact_path triple ────────
test_output_contract() {
    if [ ! -f "$REGISTRY_JS" ] || [ ! -f "$EMIT_JS" ]; then
        fail "2: registry or emit module missing — cannot check output contract"
        return
    fi
    local out
    out=$(run_with_timeout 30 node -e '
      const reg = require(process.argv[1]);
      const emit = require(process.argv[2]);
      const entry = reg.workers["session-close-gate"];
      if (!entry) { process.stdout.write("NO-ENTRY"); process.exit(0); }
      if (entry.renderer !== "status-triple") {
        process.stdout.write("RENDERER:" + entry.renderer); process.exit(0);
      }
      const text = emit.render(entry, {
        status: "complete",
        summary: "gate_action=proceed; SC-4 findings: 0",
        artifactPath: "/tmp/gate.json",
      });
      const lines = text.split("\n").filter((l) => l !== "");
      // Unquoted triple: keys in order, and no value may be double-quoted.
      const keys = lines.map((l) => l.split(":")[0]).join(",");
      const quoted = lines.some((l) => /^[a-z_]+: "/.test(l));
      process.stdout.write(quoted ? "QUOTED:" + keys : keys);
    ' "$(nodepath "$REGISTRY_JS")" "$(nodepath "$EMIT_JS")" 2>&1)
    if [ "$out" = "status,summary,artifact_path" ]; then
        pass "2: rendered output contract is the unquoted status/summary/artifact_path triple"
    else
        fail "2: output contract incorrect" "rendered keys='$out'"
    fi
}

# ── Test 3: gate_action proceed is produced ───────────────────────────────────
test_gate_action_proceed() {
    if [ ! -f "$WORKER_JS" ]; then
        fail "3: worker module missing — cannot evaluate gate_action"
        return
    fi
    local out
    out=$(run_with_timeout 30 node -e '
      const w = require(process.argv[1]);
      const now = Date.now();
      // Settled alert phase: nothing to wait for.
      const a = w.evaluateAlert({ alert: { alert_phase: "done" } }, now);
      // Stale pending alert (armed well beyond the phase timeout): proceed anyway.
      const stale = new Date(now - 3600 * 1000).toISOString();
      const b = w.evaluateAlert(
        { alert: { alert_phase: "pending", alert_armed_at: stale, last_run_at: null } }, now);
      process.stdout.write(a.gateAction + "," + b.gateAction);
    ' "$(nodepath "$WORKER_JS")" 2>&1)
    if [ "$out" = "proceed,proceed" ]; then
        pass "3: worker yields gate_action=proceed for settled and timed-out alert phases"
    else
        fail "3: gate_action proceed not produced" "got='$out' (want 'proceed,proceed')"
    fi
}

# ── Test 4: gate_action yield is produced ─────────────────────────────────────
test_gate_action_yield() {
    if [ ! -f "$WORKER_JS" ]; then
        fail "4: worker module missing — cannot evaluate gate_action"
        return
    fi
    local out
    out=$(run_with_timeout 30 node -e '
      const w = require(process.argv[1]);
      const now = Date.now();
      const fresh = new Date(now).toISOString();
      const a = w.evaluateAlert(
        { alert: { alert_phase: "pending", alert_armed_at: fresh, last_run_at: null } }, now);
      const b = w.evaluateAudit(
        { audit: { audit_phase: "pending", audit_armed_at: fresh, audit_last_run_at: null } }, now);
      process.stdout.write(String(a.gateAction) + "," + String(b.gateAction));
    ' "$(nodepath "$WORKER_JS")" 2>&1)
    if [ "$out" = "yield,yield" ]; then
        pass "4: worker yields gate_action=yield for a fresh pending alert and audit phase"
    else
        fail "4: gate_action yield not produced" "got='$out' (want 'yield,yield')"
    fi
}

# What the caller does on yield, proceed and failed: tests/skills/feature-3331-drivers-release-session-close.js.

# ── Test 6: no workflow sentinels emitted by the worker ──────────────────────
# The worker cannot mark a workflow step complete, and emit.js neutralizes sentinel-like
# bytes on top. Who records the gate step instead: Test 9.
test_no_sentinels() {
    if [ ! -f "$WORKER_JS" ]; then
        fail "6: worker module missing — cannot check sentinels"
        return
    fi
    if grep -qE '<<[[:space:]]*WORKFLOW_' "$WORKER_JS"; then
        fail "6: worker contains workflow sentinels (prohibited in worker context)"
        return
    fi
    pass "6: worker emits no sentinel"
}

# ── Test 7: no AskUserQuestion anywhere in the worker ────────────────────────
test_no_ask() {
    if [ ! -f "$WORKER_JS" ]; then
        fail "7: worker module missing — cannot check AskUserQuestion"
        return
    fi
    if grep -qF 'AskUserQuestion' "$WORKER_JS"; then
        fail "7: worker references AskUserQuestion (a plain script cannot ask the user)"
    else
        pass "7: worker contains no AskUserQuestion"
    fi
}

# ── Test 8: worker invokes no skills ──────────────────────────────────────────
# Source scan plus the structural guarantee: the registry caps this worker's
# external binaries and named scripts, so no skill dispatch surface exists.
test_no_skill_invocations() {
    if [ ! -f "$WORKER_JS" ] || [ ! -f "$REGISTRY_JS" ]; then
        fail "8: worker module or registry missing — cannot check skill invocations"
        return
    fi
    if grep -qE '`/[a-z]|Skill tool|subagent_type' "$WORKER_JS"; then
        fail "8: worker contains skill invocations (prohibited)"
        return
    fi
    local caps
    caps=$(run_with_timeout 30 node -e '
      const reg = require(process.argv[1]);
      const e = reg.workers["session-close-gate"];
      const ext = (e.binaries.external || []).slice().sort().join("|");
      const scripts = Object.keys(e.binaries.scripts || {}).sort().join("|");
      process.stdout.write(ext + " :: " + scripts);
    ' "$(nodepath "$REGISTRY_JS")" 2>&1)
    if [ "$caps" = "node :: report|writeAlert|writeAudit" ]; then
        pass "8: worker invokes no skills; capability surface is node + 3 supervisor CLIs"
    else
        fail "8: unexpected capability surface" "got='$caps'"
    fi
}

# ── Test 9: the gate step is recorded on the success path, by the closing CLI ─
# #3382: a sentinel is refused for both marks of the close, and names that CLI.
test_close_cli_records_gate() {
    local out
    out=$(run_with_timeout 110 node -e '
      const V = require(process.argv[1]);
      const { checkReleaseCompletion } = V.F.mod("hooks/workflow-state/record-step-verdict/release-steps.js");
      const sid = V.newSession("gate-success");
      const refused = [V.GATE, V.FINAL].every((step) => {
        const r = checkReleaseCompletion(sid, step, "complete", "sentinel", {}, () => null);
        return r && r.ok === false && r.message.includes("session-close-complete.js");
      });
      const early = V.complete(sid).rc + ":" + V.marks(sid).join("+");
      V.display(sid);
      V.runLeftovers(sid);
      const r = V.complete(sid);
      process.stdout.write("sentinel-refused=" + refused + "," + early + "," + r.rc + ":" + V.marks(sid).join("+"));
    ' "$DISPLAY_FIXTURE_JS" 2>&1)
    if [ "$out" = "sentinel-refused=true,3:pending+pending,0:complete+complete" ]; then
        pass "9: only the closing CLI records the gate and the final report, on success; a sentinel is refused"
    else
        fail "9: the closing CLI does not record the gate step as expected" "got='$out'"
    fi
}

test_worker_exists
test_output_contract
test_gate_action_proceed
test_gate_action_yield
test_no_sentinels
test_no_ask
test_no_skill_invocations
test_close_cli_records_gate

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL"
exit $FAIL
