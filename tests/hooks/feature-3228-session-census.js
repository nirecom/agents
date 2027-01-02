"use strict";
// Tests: hooks/lib/session-census.js, hooks/lib/qcd-kpi/inject.js, hooks/lib/pm-instructions/inject.js
// Tags: TL2, scope:issue-specific, qcd-kpi, issue-3228, session-census, pm-level, fail-open, issue-2944, pm-dashboard
// #3228 detail: takeCensus({now, budgetMs}) counts the live sessions of the host from the Claude Code sessions dir and
// the workflow state -> {qcdMaxFixerSessions, max, workflow, pm, reserved} or {unknown: true, max}; never throws. A pml2
// QCD-KPI block takes the census once per assembly through a shared censusHolder (decision 4).
// Live pid = this test process; dead pid = one no process can have. MAX_SESSIONS_PER_HOST=7 in a tmp AGENTS_MAIN_ROOT/.env.
// HOME / USERPROFILE point at a tmp home before any module loads: the census reads the host-wide
// <os.homedir()>/.agents/session-reservations/reservations.json (decision 1), never the developer's real one.
// Fixtures and markers only: every case lives in a fragment under feature-3228-session-census/.
// TL3 gap: a real host with many concurrent Claude Code sessions (pid reuse, Windows EPERM) is not exercised.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, beforeEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const P = require("../lib/pm-state-fixture");
const RP = require("../lib/release-part-fixture");
const { ON, expectHere } = require("./feature-3228-qcd-kpi/expected-seed");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "qcd-session-census-"));
const SAVED = ["CLAUDE_CONFIG_DIR", "MAX_SESSIONS_PER_HOST", "AGENTS_STATE_DIR", "HOME", "USERPROFILE", "AGENTS_MAIN_ROOT", "RUN_QCD_KPI"].map((k) => [k, process.env[k]]);
const HOME = path.join(TMP, "home");
fs.mkdirSync(HOME);
Object.assign(process.env, ON, { HOME: expectHere(HOME), USERPROFILE: HOME });
// The census reads MAX_SESSIONS_PER_HOST from AGENTS_MAIN_ROOT/.env (readDefaultEnvFile): a tmp root, never the real .env.
const ENV_ROOT = path.join(TMP, "env-root");
fs.mkdirSync(ENV_ROOT);
process.env.AGENTS_MAIN_ROOT = ENV_ROOT;
const setMaxEnv = (text) => fs.writeFileSync(path.join(ENV_ROOT, ".env"), text);
const RES_DIR = path.join(HOME, ".agents", "session-reservations");
after(() => {
  for (const [k, v] of SAVED) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  fs.rmSync(TMP, { recursive: true, force: true });
  restore();
});
beforeEach(() => {
  delete process.env.MAX_SESSIONS_PER_HOST;
  setMaxEnv("MAX_SESSIONS_PER_HOST=7\n");
  fs.rmSync(RES_DIR, { recursive: true, force: true });
});
const CRAW = P.load("hooks/lib/session-census.js");
// #3228 wait state: takeCensus gains a waiting count; the cases written before it pin the other keys, so C drops a zero
// (or absent) waiting. The waiting cases use CRAW and pin waiting themselves. #3380: the same for a zero unstated.
const C = {
  get CENSUS_BUDGET_MS() { return CRAW.CENSUS_BUDGET_MS; },
  takeCensus(opts) { const r = CRAW.takeCensus(opts); for (const k of ["waiting", "unstated"]) if (r && !r.unknown && !r[k]) delete r[k]; return r; },
};
const Q = P.load("hooks/lib/qcd-kpi/inject.js");
// Above every pid an OS hands out: the pid of an exited child can be reused while the test runs.
const DEAD_PID = 0x7ffffffc;
assert.throws(() => process.kill(DEAD_PID, 0), { code: "ESRCH" });
let nSid = 0;
let nDir = 0;

// session(kind) -> a fresh sid whose state is kind: "wf" (active workflow), "pm" (active PM, workflow too),
// "archived" (archived PM, no workflow), "none" (no state file), "corrupt" (unparsable state file),
// "done" (final_report complete), "paused" / "off" (active workflow with a next-step pause / WORKFLOW_OFF marker),
// "pending" (workflow_init not complete), "merged" (merge_to_main complete), "aborted" (own workflow_aborted),
// "copied-abort" (a workflow_aborted only inside the session-upstream copy, seq <= upstream_copy_seq),
// "reinit" (merged, then a reinit-entry cycle_boundary), "reopened" (reinit, then workflow_init complete again) and
// "split" (release part 1 of 3 merged).
const WS = () => P.load("hooks/workflow-state");
function session(kind) {
  const sid = P.uuid(0x32282000 + ++nSid);
  if (["wf", "done", "paused", "off", "merged", "aborted", "copied-abort", "reinit", "reopened"].includes(kind)) P.seedState(sid, { wfInit: "complete" });
  if (kind === "pending") P.seedState(sid, {});
  if (kind === "done") WS().markStep(sid, "final_report", "complete");
  if (["merged", "reinit", "reopened"].includes(kind)) WS().markStep(sid, "merge_to_main", "complete");
  if (kind === "split") { RP.session(sid, { step: "cleanup", parts: RP.PARTS }); RP.append(sid, RP.delivered(1)); }
  if (["reinit", "reopened"].includes(kind)) assert.ok(P.load("hooks/workflow-state/cycle-state.js").closeCycleIfFinished(sid, "reinit-entry"), "no cycle_boundary");
  if (kind === "reopened") WS().markStep(sid, "workflow_init", "complete");
  if (["aborted", "copied-abort"].includes(kind)) assert.deepStrictEqual(P.load("hooks/workflow-state/workflow-abort.js").recordWorkflowAborted(sid, { reason: "census fixture", origin: "abort-sentinel" }), { recorded: true, reason: null });
  if (kind === "copied-abort") { const st = P.raw(sid); st.upstream_session_id = P.uuid(0x322827ff); st.upstream_copy_seq = st.events.reduce((m, e, i) => Math.max(m, Number.isInteger(e.seq) ? e.seq : i + 1), 0); P.writeRaw(sid, st); }
  if (kind === "paused") assert.ok(P.load("hooks/lib/next-step-pause-marker.js").writePauseMarker(sid, { reason: "census fixture" }));
  if (kind === "off") fs.writeFileSync(path.join(P.load("hooks/workflow-state").getSessionStateDir(sid), `${sid}.workflow-off`), "fixture\n");
  if (kind === "pm") P.seedPm(sid, P.pm({ id: `pm-census${String(nSid).padStart(4, "0")}`, name: "PM-census" }), { wfInit: "complete" });
  if (kind === "archived") P.seedPm(sid, Object.assign(P.pm({ id: `pm-archiv${String(nSid).padStart(4, "0")}`, name: "PM-old" }), { archived_at: "2026-11-30T00:00:00.000Z" }));
  if (kind === "corrupt") { fs.mkdirSync(path.dirname(P.statePath(sid)), { recursive: true }); fs.writeFileSync(P.statePath(sid), "{not json"); }
  return sid;
}
// useSessions(list) -> points CLAUDE_CONFIG_DIR at a fresh Claude config dir whose sessions/ holds one entry per
// [kind, alive] pair (alive false -> DEAD_PID; kind {sid} -> that already seeded sid); list null -> no sessions dir.
function useSessions(list) {
  const dir = path.join(TMP, `cfg-${++nDir}`);
  fs.mkdirSync(dir, { recursive: true });
  if (list !== null) {
    fs.mkdirSync(path.join(dir, "sessions"));
    list.forEach(([kind, alive], i) => fs.writeFileSync(path.join(dir, "sessions", `${i}.json`), JSON.stringify({ sessionId: typeof kind === "object" ? kind.sid : session(kind), name: `s${i}`, updatedAt: Date.now(), pid: alive === false ? DEAD_PID : process.pid })));
  }
  process.env.CLAUDE_CONFIG_DIR = dir;
  return dir;
}
const live = (kind, n) => Array.from({ length: n }, () => [kind, true]);
const count = (workflow, pm, qcdMaxFixerSessions, reserved = 0) => ({ qcdMaxFixerSessions, max: 7, workflow, pm, reserved });
const nextDir = (stem) => { const d = path.join(TMP, `${stem}-${++nDir}`); fs.mkdirSync(d, { recursive: true }); return d; };
// listings(fn) -> how many times fn listed a sessions dir.
function listings(fn) {
  let listed = 0;
  const spied = ["readdirSync", "opendirSync"].map((k) => [k, fs[k]]);
  for (const [k, real] of spied) fs[k] = function spy(p, ...rest) { if (/[\\/]sessions[\\/]?$/.test(String(p))) listed += 1; return real.call(this, p, ...rest); };
  try { fn(); } finally { for (const [k, real] of spied) fs[k] = real; }
  return listed;
}
const RES_FILE = path.join(RES_DIR, "reservations.json");
// rec(issue, o) -> one reservation record (decision 1 shape); valid for 12 h and unclaimed unless o says otherwise.
let nRec = 0;
function rec(issue, o = {}) {
  const now = Date.now();
  return Object.assign({ id: `${process.pid}.c${++nRec}`, purpose: "qcd-fixer", issue, holder_session: P.uuid(0x3228e000 + nRec), reserved_at: new Date(now).toISOString(), expires_at: new Date(now + 12 * 3600 * 1000).toISOString(), claimed_by: null }, o);
}
// writeReservations(records | string) -> writes the host-wide reservations file under the pinned tmp home.
function writeReservations(records) {
  fs.mkdirSync(RES_DIR, { recursive: true });
  fs.writeFileSync(RES_FILE, typeof records === "string" ? records : JSON.stringify({ version: 1, reservations: records }));
}
const readReservations = () => JSON.parse(fs.readFileSync(RES_FILE, "utf8")).reservations;
const ctx = {
  C, CRAW, Q, P, session, useSessions, live, count, TMP, ENV_ROOT, setMaxEnv, RES_DIR, RES_FILE, DEAD_PID, nextDir, listings,
  rec, writeReservations, readReservations,
};

const N = require("./feature-3228-session-census/count-cases")(ctx);
caseBegin("session-census-count", "hooks/lib/session-census.js");
N.counts();
caseEnd();

caseBegin("session-census-max", "hooks/lib/session-census.js");
N.max();
caseEnd();

caseBegin("session-census-unknown", "hooks/lib/session-census.js");
N.unknown();
caseEnd();

const J = require("./feature-3228-session-census/inject-cases")(ctx);
caseBegin("session-census-once-per-assembly", "hooks/lib/qcd-kpi/inject.js");
J.oncePerAssembly();
caseEnd();

caseBegin("session-census-once-per-pm-face", "hooks/lib/pm-instructions/inject.js");
J.oncePerPmFace();
caseEnd();

caseBegin("session-census-periodic-reinject", "hooks/lib/pm-instructions/inject.js");
J.periodicReinject();
caseEnd();

const R = require("./feature-3228-session-census/reservation-cases")(ctx);
caseBegin("session-census-kind", "hooks/lib/session-census.js");
R.kinds();
caseEnd();

caseBegin("session-census-reserved", "hooks/lib/session-census.js");
R.reserved();
caseEnd();

const W = require("./feature-3228-session-census/claim-cases")(ctx);
caseBegin("session-reservations-claim", "hooks/lib/session-reservations.js");
W.claimLib();
caseEnd();

caseBegin("write-context-claim", "bin/workflow/lib/workflow-init/phases/write-context.js");
W.claimWriteContext();
caseEnd();

const WT = require("./feature-3228-session-census/waiting-cases")(ctx);
caseBegin("session-census-waiting", "hooks/lib/session-census.js");
WT.waiting();
caseEnd();

const WL = require("./feature-3228-session-census/workflow-list-cases")(ctx);
caseBegin("session-census-workflow-list", "hooks/lib/session-census.js");
WL.workflowList();
caseEnd();

caseBegin("session-census-list-leaves-counts", "hooks/lib/session-census.js");
WL.unchanged();
caseEnd();

const U = require("./feature-3228-session-census/unstated-cases")(ctx);
caseBegin("session-census-unstated", "hooks/lib/session-census.js");
U.unstated();
caseEnd();
