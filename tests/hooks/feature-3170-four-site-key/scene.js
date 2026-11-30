"use strict";
// Scene helpers shared by ../feature-3170-four-site-key.js and ./accepted-rearm-cases.js: one
// scene dir per case (both pins point at it), a git repo on a feature branch, plan artifacts, a
// terminal run that judged every sub-check at the keys the writer computes now, and the four
// consumers run in a child with the scene env: settle (judgeStage), TR5 gate, pre-merge backstop and
// the Stop edge (armFromCandidates).
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const X = require("../feature-2698-supervisor/fixture");
const UV = require("../feature-2698-supervisor/uv-scene");

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f2859-"));
const H = UV.make(ROOT);
const cleanup = () => X.rmRoot(ROOT);
const lib = (rel) => JSON.stringify(X.lib(rel));

// writeSteps(s, steps) -> the workflow state of the scene session holding step_status events.
function writeSteps(s, steps) {
  const at = new Date().toISOString();
  const events = Object.entries(steps).map(([step, status], i) => ({ kind: "step_status", step, status, at, provenance: "observed", origin: "test-fixture", seq: i + 1 }));
  fs.writeFileSync(path.join(s.dir, `${s.sid}.json`), JSON.stringify({
    version: 2, session_id: s.sid, created_at: at, session_start_context: { cwd: s.dir, git_branch: "feature/uv" }, workflow_type: "wf-code", events,
  }));
}

// keys(s, cwd) -> {f, ik}: computeFreshnessKey and every sub-check's input key, as the writer records them.
function keys(s, cwd) {
  return JSON.parse(X.nodeEval(s.dir, `
const fp = require(${lib("hooks/lib/diff-fingerprint.js")});
const ar = require(${lib("hooks/lib/supervisor-state-writer/audit-run.js")});
const t = require(${lib("hooks/lib/audit-triggers.js")});
const [sid, cwd] = process.argv.slice(2);
const dir = process.env.WORKFLOW_PLANS_DIR;
const f = fp.computeFreshnessKey(cwd, dir, sid);
const ik = {};
for (const id of t.ALL_SUB_CHECK_IDS) ik[id] = ar.inputKeyForSubCheck(id, t.SUB_CHECKS[id], f, sid, dir);
process.stdout.write(JSON.stringify({ f, ik }));`, [s.sid, cwd]));
}

const ALL = ["intent-internal", "intent-outline", "outline-detail", "declared-files-snapshot", "detail-code", "scope-drift", "systemic-risk", "recurrence-patterns"];

// fullRun(id, verdict, k, tr) -> a terminal entry that judged every sub-check at keys k.
const fullRun = (id, verdict, k, tr = "TR5") => ({
  id, outcome: "terminal", cause: "step-complete:user_verification", tr_ids: [tr], verdict,
  freshness_key: k.f.freshness_key, artifact_keys: k.f.artifact_keys, trigger_input_keys: { [tr]: k.f.input_version },
  sub_checks: ALL.slice(), input_key: Object.assign({}, k.ik), terminal_at: UV.now(), verdict_summary: `fixture ${verdict}`,
});

// setup(tag, o) -> {s, cwd, k}: plans written (o.names, default all three), o.steps written as the
// workflow state, a terminal run seeded (o.verdict, default WARN) judged at the current keys, and the
// run accepted through the real sentinel handler unless o.accept === false.
function setup(tag, o = {}) {
  const s = H.scene(tag);
  const cwd = H.gitRepo();
  fs.writeFileSync(path.join(cwd, "work.txt"), "change\n");
  if (o.steps) writeSteps(s, o.steps);
  UV.writePlans(s, o.names || ["intent", "outline", "detail"]);
  const k = keys(s, cwd);
  UV.seedRuns(s, [fullRun("run-0001", o.verdict || "WARN", k, o.tr || "TR5")]);
  const accepted = o.accept === false ? "" : UV.accept(s, "run-0001");
  return { s, cwd, k, accepted };
}

const crlf = (s, name) => fs.writeFileSync(path.join(s.dir, `${s.sid}-${name}.md`), `# ${name}\r\nv1\r\n`);
const edit = (s, name) => fs.appendFileSync(path.join(s.dir, `${s.sid}-${name}.md`), "a meaningful new line\n");

// stop(s, cwd, trs) -> armFromCandidates on one edge candidate per TR (own sub-checks from audit-triggers).
function stop(s, cwd, trs) {
  return JSON.parse(X.nodeEval(s.dir, `
const a = require(${lib("hooks/supervisor-guard/audit-arm.js")});
const t = require(${lib("hooks/lib/audit-triggers.js")});
const w = require(${lib("hooks/lib/supervisor-state-writer.js")});
const [sid, cwd, trs] = process.argv.slice(2);
const cands = JSON.parse(trs).map((tr) => ({ tr_id: tr, sub_checks: t.triggerById(tr).sub_checks.slice(),
  transition: tr === "TR6" ? null : "fixture:" + tr + ":complete", cause: "fixture:" + tr }));
const r = a.armFromCandidates(sid, cands, { state: w.readState(sid), cwd, plansDir: process.env.WORKFLOW_PLANS_DIR, planSessionId: sid, launchShown: true });
process.stdout.write(JSON.stringify(r));`, [s.sid, cwd, JSON.stringify(trs)]));
}

// settle(s, step) -> judgeStage for a plan stage of the scene session.
function settle(s, step) {
  return JSON.parse(X.nodeEval(s.dir, `
const p = require(${lib("hooks/lib/pre-confirm-audit.js")});
const [sid, step] = process.argv.slice(2);
process.stdout.write(JSON.stringify(p.judgeStage(sid, step, { plans_dir: process.env.WORKFLOW_PLANS_DIR, plan_session_id: sid })));`, [s.sid, step]));
}

const auditOf = (s) => (X.readSup(s.dir, s.sid) || {}).audit || {};
const isHold = (r) => typeof r === "string" && r !== "APPROVE" && !UV.isArm(r);

module.exports = {
  ROOT, H, X, UV, ALL, cleanup, writeSteps, keys, fullRun, setup, crlf, edit, stop, settle, auditOf, isHold,
  tr5At: UV.tr5At, preMerge: UV.preMerge, isArm: UV.isArm,
};
