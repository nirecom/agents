"use strict";
// #3309 world of ../feature-3309-leftover-run-gate.js: a session whose plan audit run is still waiting for its PM
// after the plan was approved, placed at the approved plan stage, at user_verification or at a step between them.
// Runs are armed by the real armStage; the gate, bin/pm-destination and the sentinel hook are real children,
// and only the PM owner lookup is stubbed (feature-3144 owner-stub-preload.js).
const fs = require("fs");
const path = require("path");
const assert = require("node:assert");
const { spawnSync } = require("child_process");
const D = require("../../hooks/feature-2853-pre-confirm-audit/driver");
const PR = require("../../hooks/feature-2853-pre-confirm-audit/pm-route-cases");
const P = require("../../hooks/feature-3144-pm-review-writer/fixture");

const { X } = D;
const F = PR.fx();
// The gates after the plans read the environment, so the caller's own CONFIRM_ values are replaced.
Object.assign(process.env, PR.pmEnv(), { CONFIRM_WORKTREE: "on", CONFIRM_TESTS: "on", CONFIRM_CODE: "on", CONFIRM_DOCS: "on" });
const mod = (rel) => require(path.join(D.ROOT, rel));
const PCA = mod("hooks/lib/pre-confirm-audit.js");

const STAGE = "outline";
const ISSUES = [3901, 3902];
const PLACES = ["approved plan stage", "user_verification"];
const STEPS = ["workflow_init", "clarify_intent", "research", "outline", "detail", "branching_complete", "write_tests",
  "review_tests", "write_code", "run_tests", "review_security", "docs", "review_docs", "push_branch", "user_verification"];
const PLAN_STEPS = ["clarify_intent", "outline", "detail"];

// session(place, {unapproved}) -> a session whose pending step is place (one of PLACES or a step name). Every plan
// up to that step is approved; unapproved leaves the pending plan step itself without its approval.
function session(place, opts) {
  const sid = X.uuidSid(3309);
  const refs = ISSUES.map((n) => `- example-owner/example-repo#${n} fixture`).join("\n");
  X.F.writePlan(sid, "intent", `# Intent\n\n## Goal\n\nfixture goal\n\n## Issues\n\n${refs}\n\n## Constraints\n\nnone\n`);
  X.F.writePlan(sid, "outline");
  const at = STEPS.indexOf(place === PLACES[0] ? STAGE : place);
  assert.ok(at > 0, `fixture: no such place: ${place}`);
  if (at >= STEPS.indexOf("detail")) X.F.writePlan(sid, "detail");
  const steps = Object.fromEntries(STEPS.slice(0, at).map((s) => [s, "complete"]));
  const last = at - (opts && opts.unapproved ? 1 : 0);
  const approvals = PLAN_STEPS.filter((s) => STEPS.indexOf(s) <= last).map((step) => ({ step }));
  X.F.writeState(sid, Object.assign(steps, { [STEPS[at]]: "pending" }), approvals);
  return sid;
}

// leave(sid, {step, dest, once, fallback}) -> the id of a new unfinished run of a plan audit (the outline's by default).
function leave(sid, opts) {
  const o = opts || {};
  const r = PCA.armStage(sid, o.step || STAGE, {}, { force: true, dest: o.dest && o.dest.session_id, once: o.once, fallback: o.fallback });
  assert.ok(r.ok && r.audit_run_id, `fixture: the run was not armed: ${D.show(r)}`);
  return r.audit_run_id;
}

const gate = (sid, route, more) => PR.gateAt(sid, (route ? ["--audit-route", route] : []).concat(more || []));
const destOf = (sid, run) => P.W().destOfRun(F.findings(sid), run) || null;
const slotOf = (sid) => { const a = D.audit(sid); return { run: a.audit_run_id, phase: a.audit_phase }; };
const retired = (sid, run) => (D.runEntry(sid, run) || {}).outcome === "discarded-stale";

// pmDestination(sid, run) -> {code, dest, pm} of the real bin/pm-destination.
function pmDestination(sid, run) {
  const r = spawnSync(process.execPath, [path.join(D.ROOT, "bin/pm-destination"), "--session", sid, "--audit-run", run],
    { env: D.childEnv({}, PR.pmEnv()), encoding: "utf8", timeout: 60000, cwd: X.TDIR });
  const val = (k) => (new RegExp(`^${k}=(.*)$`, "m").exec(r.stdout || "") || [])[1];
  return { code: r.status, dest: val("DESTINATION"), pm: val("PM_SESSION_ID"), out: (r.stdout || "") + (r.stderr || "") };
}

// RERUN: the stopped command is run again once the wait ends; the --audit-route rerun of a question is not one.
const RERUN = /(re-?run|retry|again)[^.]{0,80}(command|pr-link|merge|session-close)|(command|pr-link|merge|session-close)[^.]{0,120}(re-?run|retry|again)/i;
const ACCEPT = /WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED: (run-\d{4,})/;
const acceptId = (text) => (ACCEPT.exec(String(text)) || [])[1] || null;
const requestRe = (run) => new RegExp(`Send run ${run} to that PM\\b`);
const reruns = (hint) => RERUN.test(String(hint).replace(/\(rerun next-step --gate --audit-route [^)]*\)/g, ""));

// gated(place) -> whether the pending step has a CONFIRM gate; without one the gate answered none.
const gated = (place) => place === PLACES[0] || Boolean(mod("hooks/lib/confirm-gate/step-gate-map.js").confirmGateForStep(place));

// accept(sid, hint) -> the real workflow-mark.js output for the acceptance command the hint shows.
function accept(sid, hint) {
  const id = acceptId(hint);
  assert.ok(id, `the hint shows no acceptance command: ${hint}`);
  return PR.mark(sid, `echo "<<WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED: ${id} the PM did not answer and the user stopped waiting>>"`);
}

// assertLeftover(g, run, action, route, place, stage): every leftover answer names the stage, the run and the way out.
function assertLeftover(g, run, action, route, place, stage) {
  assert.strictEqual(g.action, action, g.out || g.err);
  assert.ok(g.reason.startsWith(`${stage || STAGE}: `), g.reason);
  assert.match(g.reason, /pre-confirm-audit:leftover/);
  assert.ok(g.reason.includes(`pm-route:${route}`), g.reason);
  assert.strictEqual(PR.runOf(g), run, "GATE_AUDIT_RUN_ID");
  if (!gated(place)) assert.ok(reruns(g.hint), `the hint does not say to rerun the stopped command: ${g.hint}`);
}

const statePath = (sid) => mod("hooks/lib/supervisor-state-writer/shared").getStatePath(sid, { forWrite: true });
const corruptSupervisorState = (sid) => fs.writeFileSync(statePath(sid), "{ not json");
function setPhase(sid, phase) {
  const st = JSON.parse(fs.readFileSync(statePath(sid), "utf8"));
  st.audit.audit_phase = phase;
  fs.writeFileSync(statePath(sid), JSON.stringify(st));
}

module.exports = { D, F, PR, P, X, PCA, mod, PLACES, STAGE, session, leave, gate, gated, destOf, slotOf, retired, pmDestination,
  acceptId, requestRe, reruns, accept, assertLeftover, corruptSupervisorState, setPhase };
