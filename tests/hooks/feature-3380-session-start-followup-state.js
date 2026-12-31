"use strict";
// Tests: hooks/session-start-followup.js, hooks/session-start.js, hooks/workflow-state/effective-state.js, hooks/workflow-state/lifecycle.js, hooks/stop-premature-stop-guard.js, hooks/supervisor-guard.js, hooks/session-start/workflow-status.js, hooks/session-start/input.js
// Tags: TL2, scope:issue-specific, issue-3380, issue-1681, issue-1794, session-start, veto, derivation, session-inherit, provenance, stop-hook, supervisor-guard
// #3380: the first SessionStart hook shows and writes recorded values only; the state derived from evidence, and
// what next-step settles from it, belong to the second hook. Both hooks run for real, one after the other.
// TL3 gap (what this test does NOT catch):
// - a live SessionStart, where Claude Code runs both hooks at once and hands both contexts to the model
// Closest-to-action mitigation: tests/hooks/TL3-hook-session-start.sh registers the hooks for a live session.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3380-fs-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 }); });

const F = require("./feature-3380-session-start-split/fixture");
const APPROVAL = require("../lib/plan-approval-fixture");
const { recordGlossaryCheck } = require("../lib/glossary-check-record");
const REPO = F.makeRepo(path.join(TMP, "repo"));
// The in-process fixtures read the same config root as the hooks.
const world = () => { const w = F.world(TMP, REPO); process.env.AGENTS_MAIN_ROOT = w.cfg; return w; };

// #1681: an outline skip a later verdict vetoed is recorded as skipped and derived as pending.
function vetoed(w) {
  const sid = F.newSid();
  const at = new Date().toISOString();
  const steps = Object.fromEntries(["workflow_init", "clarify_intent", "research"].map((s) => [s, { status: "complete", updated_at: at }]));
  steps.outline = { status: "skipped", updated_at: at, skip_reason: "speculative", skip_verdict: { verdict: "veto", source: "record-skip-verdict-cli:test-veto", recorded_at: at } };
  const file = F.statePath(w, sid);
  fs.writeFileSync(file, JSON.stringify({
    version: 1, session_id: sid, git_branch: F.BRANCH, is_bugfix: false, workflow_type: "wf-code", created_at: at, steps, closes_issues: [1681], plan_approvals: {},
  }));
  APPROVAL.injectFile(file, ["clarify_intent"], true);
  return sid;
}

caseBegin("veto-shown-as-derived-beside-recorded", "hooks/session-start-followup.js");
test("the first hook shows the recorded value and says that it is one", () => {
  const w = world();
  const { lines } = F.run(w, F.FIRST, vetoed(w), "resume");
  assert.deepStrictEqual(lines.filter((l) => l.startsWith("- outline:")), ["- outline: skipped"]);
  assert.strictEqual(lines.filter((l) => !l.startsWith("- ") && /\brecorded\b/i.test(l)).length, 1, "lines naming the values as recorded");
});
test("the second hook shows the derived value beside the recorded one, and no step that agrees", () => {
  const w = world();
  const { lines } = F.run(w, F.LATER, vetoed(w), "resume");
  assert.deepStrictEqual(lines.filter((l) => /^- (research|outline):/.test(l)), ["- outline: pending (recorded: skipped)"]);
});
caseEnd();

// stopHook(w, rel, sid) -> what the real Stop hook answers for sid.
function stopHook(w, rel, sid) {
  const done = cp.spawnSync(process.execPath, [path.join(F.ROOT, rel)], {
    cwd: REPO, env: w.env, input: JSON.stringify({ stop_hook_active: false, session_id: sid, transcript_path: "" }), encoding: "utf8", timeout: 30000,
  });
  return { rel, rc: done.status, out: done.stdout };
}
const silent = (rel) => ({ rel, rc: 0, out: "" });

caseBegin("next-step-autopersist-is-not-adoption", "hooks/session-start-followup.js");
// #1794: the upstream has all the evidence of a complete clarify_intent but no completion, so the next-step the second
// hook runs settles it in the downstream. That settlement is nobody's work and must not count as adoption.
test("next-step's own settlement on an inherited session leaves it not started, and C4 and C2 silent", () => {
  const w = world();
  const C4 = "hooks/stop-premature-stop-guard.js";
  const C2 = "hooks/supervisor-guard.js";
  const up = F.upstream(w);
  fs.writeFileSync(path.join(w.plans, `${up}-intent.md`), "# fixture intent\n\n## Issues\n- #1794\n");
  APPROVAL.approveLive(up, "clarify_intent");
  assert.strictEqual(recordGlossaryCheck(up, "clarify_intent", REPO).code, 0, "fixture: glossary check recorded");
  const sid = F.descendant(w, up);
  const settled = () => F.raw(w, sid).events.filter((e) => e.kind === "step_status" && e.step === "clarify_intent").map((e) => `${e.status}/${e.provenance}/${e.origin}`);

  F.run(w, F.FIRST, sid, "resume");
  assert.strictEqual(F.raw(w, sid).upstream_session_id, up, "fixture: inherited");
  const afterFirst = settled();
  F.run(w, F.LATER, sid, "resume");
  const afterLater = settled();
  const isStarted = require(path.join(F.ROOT, "hooks", "workflow-state", "lifecycle.js")).isWorkflowStarted(sid);

  const c4 = stopHook(w, C4, sid);
  const supervisor = F.control(w, sid, "supervisor-state.json");
  const findings = fs.existsSync(supervisor) ? ((JSON.parse(fs.readFileSync(supervisor, "utf8")).alert || {}).findings || []) : [];
  const armed = F.P.load("hooks/lib/supervisor-state-schema.js").createEmptyState(sid);
  Object.assign(armed.alert, { alert_armed_at: new Date().toISOString(), alert_phase: "pending" });
  fs.writeFileSync(supervisor, JSON.stringify(armed));
  const c2 = stopHook(w, C2, sid);

  assert.deepStrictEqual(
    { afterFirst, afterLater, isStarted, c4, findings, c2 },
    { afterFirst: [], afterLater: ["complete/observed/next-step-evidence-resolution"], isStarted: false, c4: silent(C4), findings: [], c2: silent(C2) },
  );
});
caseEnd();
