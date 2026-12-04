"use strict";
// Tests: bin/workflow/lib/next-step/pm-audit-route.js, bin/lib/pm-state/owner.js
// Tags: TL2, scope:issue-specific, issue-3168, pm-session, pre-confirm-audit, next-step-gate, batched-owner, pm-field, issue-3205, pm-id
// #3168 end to end: the plan stage gate (`--audit-route pm[:<name>]`) resolves every closed issue's owner with ONE
// gh ancestor-chain read; only gh is faked (pmCandidatesOf -> decidedOwnersOf -> resolveOwnersBatch -> gh).
// #3205: owners come from the PM states (direct holder, else nearest held ancestor), never the Project pm field;
// the in-process cases pin resolveOwnersBatch's four results.
// TL3 gap (what this test does NOT catch):
// - a real GitHub GraphQL endpoint answering the batched query within the gate's 4000 ms bound (the fake gh answers instantly).
// - a real GitLab origin (the GitLab case only points cwd at a checkout whose origin names gitlab.com).

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test, after } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

delete process.env.CLAUDE_CODE_SESSION_ID;
const restore = isolate();
// The gate child must not load any owner stub: no preload may reach it through NODE_OPTIONS.
delete process.env.NODE_OPTIONS;
const D = require("../hooks/feature-2853-pre-confirm-audit/driver");
const P = require("../lib/pm-state-fixture");
const { ghEnv } = require("./feature-2941-pm-state-cli/gh-env");
const G = ghEnv("pm-3168-real-owner-gh-");
after(() => { G.restore(); restore(); });

const { X } = D;
const REPO = "example-owner/example-repo";
const at = (n) => `${REPO}#${n}`;
const own = (nums) => nums.map((number) => ({ number, repo: REPO }));
// Owner reads are the gh calls whose GraphQL reads issue nodes with their parent chain; no call may read the pm field.
const ownerReads = (qs) => qs.filter((q) => /issue\(number:\s*\d+/.test(q) && /parent\s*\{/.test(q));
const fieldReads = (qs) => qs.filter((q) => /projectItems|fieldValueByName|ProjectV2ItemFieldValue/.test(q));
const numsIn = (q) => [...new Set((q.match(/issue\(number:\s*(\d+)/g) || []).map((m) => m.replace(/\D/g, "")))].sort();

// session(issues) -> an outline-stage session (audit unsettled) whose intent closes REPO#<n>.
function session(issues) {
  const s = X.sessionAt("outline", { audit: false });
  const refs = issues.map((n) => `- ${at(n)} fixture`).join("\n");
  X.F.writePlan(s.sid, "intent", `# Intent\n\n## Goal\n\nfixture goal\n\n## Issues\n\n${refs}\n\n## Constraints\n\nnone\n`);
  return s.sid;
}
function gate(sid, args) {
  const env = D.childEnv({}, {});
  delete env.NODE_OPTIONS;
  const r = spawnSync(process.execPath, [path.join(D.ROOT, "bin/workflow/next-step"), "--gate", "--session", sid].concat(args), {
    env, encoding: "utf8", timeout: 60000, cwd: X.TDIR,
  });
  return Object.assign({ rc: r.status, out: r.stdout || "", err: r.stderr || "" }, D.parseGate(r.stdout));
}
const runOf = (g) => (g.lines && g.lines.GATE_AUDIT_RUN_ID) || "";
// destOf(sid, runId, pmSid) -> whether a route:pm-dest finding of runId names pmSid.
function destOf(sid, runId, pmSid) {
  const st = require(path.join(D.ROOT, "hooks/lib/supervisor-state-writer")).readState(sid) || {};
  const fs0 = (st.audit && st.audit.findings) || [];
  return fs0.some((f) => f && f.reporter === "route:pm-dest" && String(f.detail || "").includes(runId) && JSON.stringify(f).includes(pmSid));
}
const show = (g, qs) => `rc=${g.rc}\nout=${g.out.slice(0, 1500)}\nerr=${g.err.slice(0, 800)}\ngh=${JSON.stringify(qs.map((q) => q.slice(0, 160)))}`;

const PM_A = P.uuid(0x31680a01);
const PM_B = P.uuid(0x31680b01);
// The PMs hold parents only (3970 for A, 3978 for B), so every closed issue needs its ancestor chain read.
const DONE_AT = "2026-12-01T00:00:00.000Z";
fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, "pm-id-migration.json"), JSON.stringify({ version: 1, local_done_at: DONE_AT, notes_done_at: DONE_AT, done_at: DONE_AT }));
P.seedPm(PM_A, P.pm({ id: "pm-reala2345a", name: "PM-real-a", issues: own([3970]) }));
P.seedPm(PM_B, P.pm({ id: "pm-realb2345b", name: "PM-real-b", issues: own([3978]) }));
const child = (parent) => ({ parent: { number: parent, repo: REPO }, labels: [] });
const BASE_MAP = {
  [at(3971)]: child(3970), [at(3972)]: child(3970), [at(3973)]: child(3970), [at(3974)]: child(3970), [at(3975)]: child(3970),
  [at(3976)]: child(3978), [at(3977)]: child(3978),
};
G.setMap(BASE_MAP);
assert.ok(fs.existsSync(P.statePath(PM_A)) && fs.existsSync(P.statePath(PM_B)), "PM states seeded");

caseBegin("real-owner-chain-one-gh-read", "bin/lib/pm-state/owner.js");
test("R1 3 issues of one PM through the real owner chain: --audit-route pm arms with that PM, one gh owner read carries all 3", () => {
  const sid = session([3971, 3972, 3973]);
  const before = G.queries().length;
  const g = gate(sid, ["--audit-route", "pm"]);
  const qs = G.queries().slice(before);
  const reads = ownerReads(qs);
  assert.ok(runOf(g) !== "", `the gate armed a pm run: ${show(g, qs)}`);
  assert.ok(destOf(sid, runOf(g), PM_A), `the run's destination is PM-real-a: ${show(g, qs)}`);
  assert.strictEqual(reads.length, 1, `exactly one gh owner read (not one per issue): ${show(g, qs)}`);
  assert.deepStrictEqual(numsIn(reads[0]), ["3971", "3972", "3973"], `the one read carries every issue: ${show(g, qs)}`);
  assert.deepStrictEqual(fieldReads(qs), [], `no gh call read the pm field: ${show(g, qs)}`);
});
caseEnd();

caseBegin("real-owner-chain-pm-tag-pick", "bin/workflow/lib/next-step/pm-audit-route.js");
test("R2 4 issues of 2 PMs through the real owner chain: --audit-route pm:<B> arms with B, one gh owner read carries all 4", () => {
  const sid = session([3974, 3975, 3976, 3977]);
  const before = G.queries().length;
  const g = gate(sid, ["--audit-route", "pm:PM-real-b"]);
  const qs = G.queries().slice(before);
  const reads = ownerReads(qs);
  const run = runOf(g);
  assert.ok(run !== "", `the gate armed a pm run: ${show(g, qs)}`);
  assert.ok(destOf(sid, run, PM_B) && !destOf(sid, run, PM_A), `destination B only: ${show(g, qs)}`);
  assert.strictEqual(reads.length, 1, `exactly one gh owner read: ${show(g, qs)}`);
  assert.deepStrictEqual(numsIn(reads[0]), ["3974", "3975", "3976", "3977"], `the one read carries every issue: ${show(g, qs)}`);
});
caseEnd();

// The gate bound (GATE_OWNER_TIMEOUT_MS 4000) must reach the gh spawn; the hook bound (OWNER_TIMEOUT_MS 2000) must not.
// A gh answer slower than 2000 ms but well inside 4000 ms (spawn overhead included) tells the two apart.
const SLOW_GH_MS = 2500;
caseBegin("real-owner-chain-gate-timeout-bound", "bin/workflow/lib/next-step/pm-audit-route.js");
test("R3 a gh owner read slower than the hook bound and inside the gate bound: --audit-route pm still arms with the PM", () => {
  const sid = session([3971, 3972, 3973]);
  const before = G.queries().length;
  G.sleep(SLOW_GH_MS);
  const t0 = Date.now();
  let g;
  try { g = gate(sid, ["--audit-route", "pm"]); } finally { G.sleep(null); }
  const elapsed = Date.now() - t0;
  const qs = G.queries().slice(before);
  const reads = ownerReads(qs);
  assert.strictEqual(reads.length, 1, `exactly one gh owner read: ${show(g, qs)}`);
  assert.deepStrictEqual(numsIn(reads[0]), ["3971", "3972", "3973"], `the one read carries every issue: ${show(g, qs)}`);
  assert.ok(runOf(g) !== "", `the gate armed a pm run despite the slow gh (elapsed ${elapsed} ms): ${show(g, qs)}`);
  assert.ok(destOf(sid, runOf(g), PM_A), `the run's destination is PM-real-a: ${show(g, qs)}`);
  // Checked after the route: a bound that kills gh early also cuts elapsed short, and the route names that cause.
  assert.ok(elapsed >= SLOW_GH_MS, `the gh delay took effect (elapsed ${elapsed} ms): ${show(g, qs)}`);
});
caseEnd();

// In-process resolveOwnersBatch(refs, {report, timeoutMs}) under an empty pinned state dir per case (#3205).
// Chain in the fake gh: 3990 > 3991 > 3992; every other issue has no parent.
const os = require("node:os");
const owner = () => P.load("bin/lib/pm-state/owner.js");
const scan = () => P.load("hooks/pm-session/scan.js");
function checkout(origin) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-3205-owner-co-"));
  for (const a of [["init", "-q"], ["config", "core.hooksPath", "/dev/null"], ["remote", "add", "origin", origin]]) spawnSync("git", ["-C", dir, ...a], { timeout: 20000 });
  return dir;
}
const GH_CO = checkout("https://github.com/example-owner/example-repo.git");
const GL_CO = checkout("https://gitlab.com/example-owner/example-repo.git");
after(() => { for (const d of [GH_CO, GL_CO]) fs.rmSync(d, { recursive: true, force: true }); });
// alone(fn, cwd) — fn(seed) runs in an empty pinned state dir (migration recorded done) with cwd at a checkout.
function alone(fn, cwd) {
  const saved = { s: process.env.WORKFLOW_STATE_DIR, p: process.env.WORKFLOW_PLANS_DIR, cwd: process.cwd() };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-3205-owner-"));
  for (const d of ["state", "plans"]) fs.mkdirSync(path.join(dir, d));
  process.env.WORKFLOW_STATE_DIR = path.join(dir, "state");
  process.env.WORKFLOW_PLANS_DIR = path.join(dir, "plans");
  fs.writeFileSync(path.join(dir, "state", "pm-id-migration.json"), JSON.stringify({ version: 1, local_done_at: DONE_AT, notes_done_at: DONE_AT, done_at: DONE_AT }));
  process.chdir(cwd || GH_CO);
  G.setMap(Object.assign({}, BASE_MAP, { [at(3991)]: child(3990), [at(3992)]: child(3991) }));
  let k = 0;
  const seed = (id, name, nums, extra) => { const sid = P.uuid(0x32050e00 + (++k)); P.seedPm(sid, Object.assign(P.pm({ id, name, issues: own(nums) }), extra || {})); return sid; };
  try { return fn(seed); } finally {
    G.mode(null);
    G.setMap(BASE_MAP);
    process.chdir(saved.cwd);
    process.env.WORKFLOW_STATE_DIR = saved.s;
    process.env.WORKFLOW_PLANS_DIR = saved.p;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
// answers(nums) -> {r, calls}: resolveOwnersBatch over REPO#nums with a fresh report, and the gh calls it made.
function answers(nums) {
  const before = G.calls();
  const r = owner().resolveOwnersBatch(nums.map((n) => ({ repo: REPO, number: n })), { report: scan().listPmFilesReport(), timeoutMs: 15000 });
  return { r, calls: G.calls() - before, list: r && r.ok ? r.answers : nums.map(() => r) };
}
const ownerIs = (a, id, name, sid) => {
  assert.ok(a && a.ok === true && a.owner, JSON.stringify(a));
  assert.deepStrictEqual({ id: a.owner.id, name: a.owner.name, session_id: a.owner.session_id }, { id, name, session_id: sid });
};

caseBegin("owner-four-results", "bin/lib/pm-state/owner.js");
test("O1 a direct holder wins; else the nearest held ancestor (meta or not); else pm:null", () => alone((seed) => {
  const c = seed("pm-cccccccccc", "PM-c", [3990]);
  const d = seed("pm-dddddddddd", "PM-d", [3991]);
  const { list } = answers([3990, 3992, 3995]);
  ownerIs(list[0], "pm-cccccccccc", "PM-c", c);
  ownerIs(list[1], "pm-dddddddddd", "PM-d", d);
  assert.deepStrictEqual(list[2], { ok: true, owner: null });
}));
test("O2 an ended PM's issue is pm:null", () => alone((seed) => {
  seed("pm-eeeeeeeeee", "PM-e", [3996], { archived_at: "2026-11-02T00:00:00.000Z" });
  seed("pm-ffffffffff", "PM-f", [3999]);
  assert.deepStrictEqual(answers([3996]).list[0], { ok: true, owner: null });
}));
test("O3 two active PMs holding one issue is ok:false several-holders with both in several", () => alone((seed) => {
  seed("pm-gggggggggg", "PM-g", [3997]);
  seed("pm-hhhhhhhhhh", "PM-h", [3997]);
  const a = answers([3997]).list[0];
  assert.strictEqual(a.ok, false, JSON.stringify(a));
  assert.match(String(a.reason), /^several-holders: /);
  assert.ok(Array.isArray(a.several) && a.several.length === 2, JSON.stringify(a));
}));
test("O4 an ancestor read that fails is undecidable, not pm:null", () => alone((seed) => {
  seed("pm-iiiiiiiiii", "PM-i", [3990]);
  G.mode("fail");
  const a = answers([3998]).list[0];
  assert.strictEqual(a.ok, false, JSON.stringify(a));
  assert.ok(typeof a.reason === "string" && a.reason.length > 0, JSON.stringify(a));
}));
test("O5 no active PM: every ref is pm:null without any gh call", () => alone((seed) => {
  seed("pm-jjjjjjjjjj", "PM-j", [3992], { archived_at: "2026-11-02T00:00:00.000Z" });
  G.mode("fail");
  const { list, calls } = answers([3991, 3992]);
  assert.strictEqual(calls, 0);
  assert.deepStrictEqual(list, [{ ok: true, owner: null }, { ok: true, owner: null }]);
}));
test("O6 a PM state that cannot be read makes every ref undecidable pm-state-unreadable: <path>", () => alone((seed) => {
  seed("pm-kkkkkkkkkk", "PM-k", [3990]);
  const bad = P.uuid(0x32050eff);
  fs.writeFileSync(P.statePath(bad), "{ not json");
  const rep = scan().listPmFilesReport();
  assert.ok(Array.isArray(rep.entries) && rep.unreadable.some((p) => p.includes(path.basename(P.statePath(bad)))), JSON.stringify(rep.unreadable));
  for (const a of answers([3990, 3995]).list) {
    assert.strictEqual(a.ok, false, JSON.stringify(a));
    assert.ok(String(a.reason).startsWith("pm-state-unreadable: ") && a.reason.includes(path.basename(P.statePath(bad))), JSON.stringify(a));
  }
}));
test("O7 GitLab decides by the direct holder only: a held ancestor does not make an owner", () => alone((seed) => {
  const c = seed("pm-llllllllll", "PM-l", [3990]);
  const { list, calls } = answers([3990, 3991]);
  ownerIs(list[0], "pm-llllllllll", "PM-l", c);
  assert.deepStrictEqual(list[1], { ok: true, owner: null });
  assert.strictEqual(calls, 0);
}, GL_CO));
test("O8 listPmFiles() still returns the entries array; listPmFilesReport() returns {entries, unreadable}", () => alone((seed) => {
  seed("pm-mmmmmmmmmm", "PM-m", [3990]);
  const list = scan().listPmFiles();
  assert.ok(Array.isArray(list) && list.length === 1, JSON.stringify(list));
  const rep = scan().listPmFilesReport();
  assert.deepStrictEqual(Object.keys(rep).sort(), ["entries", "unreadable"]);
  assert.deepStrictEqual(rep.unreadable, []);
}));
caseEnd();
