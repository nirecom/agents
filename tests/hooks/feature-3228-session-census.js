"use strict";
// Tests: hooks/lib/session-census.js, hooks/lib/qcd-kpi/inject.js, hooks/lib/pm-instructions/inject.js
// Tags: TL2, scope:issue-specific, qcd-kpi, issue-3228, session-census, pm-level, fail-open
// #3228 detail: takeCensus({now, budgetMs}) counts the live sessions of the host from the Claude Code sessions dir and
// the workflow state -> {qcdMaxFixerSessions, max, workflow, pm, reserved} or {unknown: true, max}; never throws. A pml2
// QCD-KPI block takes the census once per assembly through a shared censusHolder (decision 4).
// Live pid = this test process; dead pid = one no OS hands out. MAX_SESSIONS_PER_HOST=7 in a tmp AGENTS_MAIN_ROOT/.env.
// HOME / USERPROFILE point at a tmp home before any module loads: the census reads the host-wide
// <os.homedir()>/.agents/session-reservations/reservations.json (decision 1), never the developer's real one.
// The kind (T-C10..12), reservation (T-C13..17) and claim (T-W1..2) cases live in feature-3228-session-census/.
// TL3 gap: a real host with many concurrent Claude Code sessions (pid reuse, Windows EPERM) is not exercised.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const P = require("../lib/pm-state-fixture");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "qcd-session-census-"));
const SAVED = ["CLAUDE_CONFIG_DIR", "MAX_SESSIONS_PER_HOST", "AGENTS_STATE_DIR", "HOME", "USERPROFILE", "AGENTS_MAIN_ROOT"].map((k) => [k, process.env[k]]);
const HOME = path.join(TMP, "home");
fs.mkdirSync(HOME);
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;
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
const DEAD_PID = 2147480000; // an exited child's pid can be reused by the OS while the tests run
let nSid = 0;
let nDir = 0;

// session(kind) -> a fresh sid whose state is kind: "wf" (active workflow), "pm" (active PM, workflow too),
// "archived" (archived PM, no workflow), "none" (no state file), "corrupt" (unparsable state file),
// "done" (final_report complete), "paused" / "off" (active workflow with a next-step pause / WORKFLOW_OFF marker),
// "pending" (workflow_init not complete), "merged" (merge_to_main complete), "aborted" (own workflow_aborted),
// "copied-abort" (a workflow_aborted only inside the session-upstream copy, seq <= upstream_copy_seq),
// "reinit" (merged, then a reinit-entry cycle_boundary) and "reopened" (reinit, then workflow_init complete again).
const WS = () => P.load("hooks/workflow-state");
function session(kind) {
  const sid = P.uuid(0x32282000 + ++nSid);
  if (["wf", "done", "paused", "off", "merged", "aborted", "copied-abort", "reinit", "reopened"].includes(kind)) P.seedState(sid, { wfInit: "complete" });
  if (kind === "pending") P.seedState(sid, {});
  if (kind === "done") WS().markStep(sid, "final_report", "complete");
  if (["merged", "reinit", "reopened"].includes(kind)) WS().markStep(sid, "merge_to_main", "complete");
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
// [kind, alive] pair (alive false -> DEAD_PID; kind {sid} -> that already seeded sid); list null -> no
// sessions dir.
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
const ctx = { C, CRAW, Q, P,session, useSessions, live, count, TMP, RES_DIR, RES_FILE, DEAD_PID, nextDir, rec, writeReservations, readReservations };

caseBegin("session-census-count", "hooks/lib/session-census.js");
test("T-C1 two live workflow sessions and one live PM, max=7 -> qcdMaxFixerSessions=4", () => {
  useSessions([...live("wf", 2), ["pm", true]]);
  assert.deepStrictEqual(C.takeCensus(), count(2, 1, 4));
});
test("T-C1 four live PMs alone weigh 0.25 each -> qcdMaxFixerSessions=6", () => {
  useSessions(live("pm", 4));
  assert.deepStrictEqual(C.takeCensus(), count(0, 4, 6));
});
test("T-C2 an entry whose pid has exited is not counted", () => {
  useSessions([["wf", true], ["wf", false], ["pm", false]]);
  assert.deepStrictEqual(C.takeCensus(), count(1, 0, 6));
});
test("T-C3 an archived PM is not a PM; a session that is both PM and workflow counts as PM only", () => {
  useSessions([["archived", true]]);
  assert.deepStrictEqual(C.takeCensus(), count(0, 0, 7));
  useSessions([["pm", true]]);
  const r = C.takeCensus();
  assert.strictEqual(r.pm, 1, JSON.stringify(r));
  assert.strictEqual(r.workflow, 0, JSON.stringify(r));
});
test("T-C4 a finished workflow is not counted; no state takes a slot as unstated; a corrupt state counts as workflow", () => {
  useSessions([["done", true], ["wf", true]]);
  assert.deepStrictEqual(C.takeCensus(), count(1, 0, 6));
  useSessions([["none", true], ["done", true], ["wf", true]]);
  assert.deepStrictEqual(C.takeCensus(), { ...count(1, 0, 5), unstated: 1 });
  useSessions([["corrupt", true], ["wf", true]]);
  assert.deepStrictEqual(C.takeCensus(), count(2, 0, 5));
});
test("T-C9 a paused and a WORKFLOW_OFF workflow session are still counted", () => {
  useSessions([["paused", true], ["off", true]]);
  assert.deepStrictEqual(C.takeCensus(), count(2, 0, 5));
});
test("T-C5 qcdMaxFixerSessions floors at 0 (eight live workflow sessions)", () => {
  useSessions(live("wf", 8));
  assert.deepStrictEqual(C.takeCensus(), count(8, 0, 0));
});
caseEnd();

caseBegin("session-census-max", "hooks/lib/session-census.js");
test("T-C6 MAX_SESSIONS_PER_HOST abc, 0, unset or no .env at all -> the default 7", () => {
  useSessions(live("wf", 1));
  for (const text of ["MAX_SESSIONS_PER_HOST=abc\n", "MAX_SESSIONS_PER_HOST=0\n", "OTHER_KEY=1\n", null]) {
    if (text === null) fs.rmSync(path.join(ENV_ROOT, ".env"), { force: true }); else setMaxEnv(text);
    assert.deepStrictEqual(C.takeCensus(), count(1, 0, 6), `.env ${JSON.stringify(text)}`);
  }
});
test("T-C6 counterpart: a positive integer MAX_SESSIONS_PER_HOST in AGENTS_MAIN_ROOT/.env is the max", () => {
  useSessions(live("wf", 1));
  setMaxEnv("MAX_SESSIONS_PER_HOST=10\n");
  assert.deepStrictEqual(C.takeCensus(), { qcdMaxFixerSessions: 9, max: 10, workflow: 1, pm: 0, reserved: 0 });
});
test("T-C6 counterpart: MAX_SESSIONS_PER_HOST in process.env is ignored; the AGENTS_MAIN_ROOT/.env value is used", () => {
  useSessions(live("wf", 1));
  setMaxEnv("MAX_SESSIONS_PER_HOST=4\n");
  process.env.MAX_SESSIONS_PER_HOST = "9";
  assert.deepStrictEqual(C.takeCensus(), { qcdMaxFixerSessions: 3, max: 4, workflow: 1, pm: 0, reserved: 0 });
  setMaxEnv("OTHER_KEY=1\n");
  assert.deepStrictEqual(C.takeCensus(), count(1, 0, 6), "an env value with no .env value must not replace the default 7");
});
caseEnd();

caseBegin("session-census-unknown", "hooks/lib/session-census.js");
test("T-C7 no sessions dir -> {unknown: true, max: 7}", () => {
  useSessions(null);
  assert.deepStrictEqual(C.takeCensus(), { unknown: true, max: 7 });
});
test("T-C7 an empty sessions dir -> {unknown: true, max: 7}, not a count of 0", () => {
  useSessions([]);
  assert.deepStrictEqual(C.takeCensus(), { unknown: true, max: 7 });
});
test("T-C7 counterpart: a sessions dir whose entries all have exited pids -> a count of 0, not unknown", () => {
  useSessions([["wf", false], ["pm", false]]);
  assert.deepStrictEqual(C.takeCensus(), count(0, 0, 7));
});
test("T-C7 budgetMs 0 -> {unknown: true, max: 7}", () => {
  useSessions(live("wf", 2));
  assert.deepStrictEqual(C.takeCensus({ budgetMs: 0 }), { unknown: true, max: 7 });
});
test("T-C7 the deadline passing in the middle of the scan -> {unknown: true, max: 7}", () => {
  useSessions(live("wf", 3));
  let t = 0;
  const now = () => { const v = t; t += 10; return v; };
  assert.deepStrictEqual(C.takeCensus({ now, budgetMs: 15 }), { unknown: true, max: 7 });
});
test("T-C7 counterpart: CENSUS_BUDGET_MS is 500", () => {
  assert.strictEqual(C.CENSUS_BUDGET_MS, 500);
});
caseEnd();

caseBegin("session-census-once-per-assembly", "hooks/lib/qcd-kpi/inject.js");
// renders(n, opts) -> how many times the sessions dir was listed over n renderQcdKpiBlock calls with opts.
function renders(n, opts) {
  const stateDir = path.join(TMP, `agents-state-${++nDir}`);
  fs.mkdirSync(path.join(stateDir, "logs"), { recursive: true });
  process.env.AGENTS_STATE_DIR = stateDir;
  let listed = 0;
  const spied = ["readdirSync", "opendirSync"].map((k) => [k, fs[k]]);
  for (const [k, real] of spied) fs[k] = function spy(p, ...rest) { if (/[\\/]sessions[\\/]?$/.test(String(p))) listed += 1; return real.call(this, p, ...rest); };
  try { for (let i = 0; i < n; i++) Q.renderQcdKpiBlock(new Date(), opts()); } finally { for (const [k, real] of spied) fs[k] = real; }
  return listed;
}
test("T-C8 one censusHolder over three pml2 renders -> the census runs once, and the header shows it", () => {
  useSessions(live("wf", 1));
  const holder = {};
  assert.strictEqual(renders(3, () => ({ level: "pml2", censusHolder: holder })), 1);
  const out = String(Q.renderQcdKpiBlock(new Date(), { level: "pml2", censusHolder: holder }));
  assert.strictEqual(out.split("\n")[0], "[qcd-kpi qcd_max_fixer_sessions=6 max=7 workflow=1 pm=0]", out);
});
test("T-C8 two pml2 renders without a holder -> the census runs twice", () => {
  useSessions(live("wf", 1));
  assert.strictEqual(renders(2, () => ({ level: "pml2" })), 2);
});
test("T-C8 other levels never take the census, holder or not", () => {
  useSessions(live("wf", 1));
  for (const level of [undefined, "pml1", "pm"]) {
    const holder = {};
    assert.strictEqual(renders(2, () => ({ level, censusHolder: holder })), 0, `level=${level}`);
  }
});
caseEnd();

caseBegin("session-census-once-per-pm-face", "hooks/lib/pm-instructions/inject.js");
const I = P.load("hooks/lib/pm-instructions/inject.js");
// The real PML2 injection path (session-start / post-compact): preparePmInjection builds the PM face (pmFace), which
// renders the QCD-KPI block in its full and minimal forms, and renderWithin(budget) renders a third, budget-sized one
// when the full block does not fit. All of them are one assembly, so the sessions dir is listed once.
test("T-C8 one PML2 PM face (full, minimal and budget forms) lists the sessions dir exactly once", () => {
  const sid = P.uuid(0x32282f01);
  P.seedPm(sid, Object.assign(P.pm({ id: "pm-facepml201", name: "PM-census-face", issues: [7301] }), { pml2: { repos: [{ repo: "o/census", at: "2026-11-01T00:00:00.000Z" }], all: null } }), { wfInit: "complete" });
  const dir = useSessions(live("wf", 1));
  fs.writeFileSync(path.join(dir, "sessions", "pm.json"), JSON.stringify({ sessionId: sid, name: "pm", updatedAt: Date.now(), pid: process.pid }));
  const stateDir = path.join(TMP, `agents-state-${++nDir}`);
  fs.mkdirSync(path.join(stateDir, "logs"), { recursive: true });
  // Broken SOFT lines make the full block larger than the minimal one, so a tight budget takes the budget form.
  const at = new Date().toISOString();
  const rows = Array.from({ length: 8 }, (_, i) => ({ kpi_id: `S${i}`, priority: i + 1, status: "measured", cadence: "daily", measured_at: at, value: 42, unit: "ms", baseline: 10, owner_pm: "pm-facepml201", hard: { breached: false, terms: [] }, soft: { breached: true, terms: ["value>20"] } }));
  fs.writeFileSync(path.join(stateDir, "logs", "qcd-kpi-ledger.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  process.env.AGENTS_STATE_DIR = stateDir;
  let listed = 0;
  const spied = ["readdirSync", "opendirSync"].map((k) => [k, fs[k]]);
  for (const [k, real] of spied) fs[k] = function spy(p, ...rest) { if (/[\\/]sessions[\\/]?$/.test(String(p))) listed += 1; return real.call(this, p, ...rest); };
  let face;
  let wide;
  let tight;
  try {
    face = I.preparePmInjection(sid, { issues: [], cwd: TMP });
    assert.ok(face && typeof face.renderWithin === "function", `not a PM face: ${JSON.stringify(face)}`);
    wide = String(face.renderWithin(8192));
    tight = String(face.renderWithin(face.minimalBytes + 40));
  } finally { for (const [k, real] of spied) fs[k] = real; }
  assert.strictEqual(listed, 1, `sessions dir listed ${listed} times over one PM face`);
  const header = "[qcd-kpi qcd_max_fixer_sessions=5 max=7 workflow=1 pm=1]";
  assert.ok(wide.split("\n").includes(header), wide);
  assert.ok(tight.split("\n").includes(header), tight);
});
caseEnd();

caseBegin("session-census-periodic-reinject", "hooks/lib/pm-instructions/inject.js");
// The periodic reinject (conv-lang-reinject.js) calls getPmInstructionsInjection(sid, {issues: []}) on every round; each
// call is its own assembly, so a reservation made between two rounds must show in the second round's header.
test("T-C18 two periodic reinjects with a reservation made between them -> the second header carries reserved=1", () => {
  const sid = P.uuid(0x32282f02);
  P.seedPm(sid, Object.assign(P.pm({ id: "pm-reinjpml21", name: "PM-census-reinject", issues: [7302] }), { pml2: { repos: [{ repo: "o/census", at: "2026-11-01T00:00:00.000Z" }], all: null } }), { wfInit: "complete" });
  const dir = useSessions(live("wf", 1));
  fs.writeFileSync(path.join(dir, "sessions", "pm.json"), JSON.stringify({ sessionId: sid, name: "pm", updatedAt: Date.now(), pid: process.pid }));
  const stateDir = nextDir("agents-state");
  fs.mkdirSync(path.join(stateDir, "logs"), { recursive: true });
  const at = new Date().toISOString();
  fs.writeFileSync(path.join(stateDir, "logs", "qcd-kpi-ledger.jsonl"), `${JSON.stringify({ kpi_id: "S0", priority: 1, status: "measured", cadence: "daily", measured_at: at, value: 42, unit: "ms", baseline: 10, owner_pm: "pm-reinjpml21", hard: { breached: false, terms: [] }, soft: { breached: true, terms: ["value>20"] } })}\n`);
  process.env.AGENTS_STATE_DIR = stateDir;
  const headerOf = (text) => String(text).split("\n").find((l) => l.startsWith("[qcd-kpi ")) || `no header in: ${text}`;
  const first = I.getPmInstructionsInjection(sid, { issues: [] });
  assert.strictEqual(headerOf(first), "[qcd-kpi qcd_max_fixer_sessions=5 max=7 workflow=1 pm=1]", "first round");
  writeReservations([rec("o/census#7303")]);
  const second = I.getPmInstructionsInjection(sid, { issues: [] });
  assert.strictEqual(headerOf(second), "[qcd-kpi qcd_max_fixer_sessions=4 max=7 workflow=1 pm=1 reserved=1]", "second round");
});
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

const U = require("./feature-3228-session-census/unstated-cases")(ctx);
caseBegin("session-census-unstated", "hooks/lib/session-census.js");
U.unstated();
caseEnd();
