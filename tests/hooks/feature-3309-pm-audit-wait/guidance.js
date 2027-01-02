"use strict";
// #3309 shared by ../feature-3309-pm-audit-wait.js and ../feature-3309-pm-audit-wait-stop.js: a plan audit run
// left waiting for its PM, and the judge of the one wait text every route shows. Requires isolate() first.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const mod = (rel) => require(path.join(ROOT, rel));
const PM_SID = "33090000-0000-4000-8000-000000000001";

// leave(sid, {step, dest, fallback}) -> the id of a pending plan audit run; dest: null leaves it without a PM.
// The caller pins WORKFLOW_PLANS_DIR at the plans of sid.
function leave(sid, opts) {
  const o = Object.assign({ step: "outline", dest: PM_SID }, opts);
  const r = mod("hooks/lib/pre-confirm-audit.js").armStage(sid, o.step, {}, { force: true, dest: o.dest, fallback: o.fallback });
  assert.ok(r.ok && r.audit_run_id, `fixture: the run was not armed: ${JSON.stringify(r)}`);
  return r.audit_run_id;
}
const statePath = (sid) => mod("hooks/lib/supervisor-state-writer/shared").getStatePath(sid, { forWrite: true });
const stateBytes = (sid) => fs.readFileSync(statePath(sid), "utf8");
const auditOf = (sid) => JSON.parse(stateBytes(sid)).audit;
// patchAudit(sid, over): sets audit fields no writer of this checkout sets on its own (a frozen or older slot).
function patchAudit(sid, over) {
  const st = JSON.parse(stateBytes(sid));
  Object.assign(st.audit, over);
  fs.writeFileSync(statePath(sid), JSON.stringify(st));
}

// ordersAudit(text) -> whether a sentence tells the reader to start the supervisor-audit subagent.
const ordersAudit = (text) => /^(Audit run ID|Sub-checks):/m.test(text) || String(text).split(/[.;\n]/).some((s) =>
  /\b(launch|start|run|invoke|spawn)\b[^]*supervisor-audit/i.test(s) && !/\b(not|never|no|without)\b/i.test(s));

// assertWaitText(text, run, what): the run, the gate as the next action, the acceptance, the rerun of the command.
function assertWaitText(text, run, what) {
  const t = String(text);
  assert.ok(t.includes(run), `${what}: the run id; ${t}`);
  assert.match(t, /next-step"? --gate/, `${what}: the next action`);
  assert.ok(t.includes(`WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED: ${run}`), `${what}: the acceptance command; ${t}`);
  assert.match(t, /(re-?run|retry|again)[^]{0,120}command|command[^]{0,120}(re-?run|retry|again)/i, `${what}: the stopped command`);
  assert.ok(!ordersAudit(t), `${what}: it tells to start the audit subagent; ${t}`);
  assert.doesNotMatch(t, /undefined/, what);
}

module.exports = { ROOT, mod, PM_SID, leave, stateBytes, auditOf, patchAudit, ordersAudit, assertWaitText };
