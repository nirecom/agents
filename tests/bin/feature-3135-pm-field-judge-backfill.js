"use strict";
// Tests: bin/lib/tracker-fields/expected.js, bin/lib/tracker-fields/judge.js, skills/migrate-tracker/scripts/repair.js, skills/migrate-tracker/scripts/needs.js
// Tags: TL2, scope:issue-specific, pm-session, migrate, issue-3135, issue-3205, feature-3142, projects-v2
// #3135 detection and repair of a board missing a tracker field (#3205 retired the pm field, its values and the
// backfill: tests/bin/feature-3205-tracker-pm-field-retire.js owns that). Assumed contracts:
//   expected.js EXPECTED_FIELDS [{name, dataType, options?}]; judge.js judge({fields}) ->
//   {needed, missing, diagnostics:[{kind, message}]}; repair.js repair({judge, ensure}) -> {ok, reason?}.
// TL3 gap (what this test does NOT catch):
// - the real field discovery query and ensure-project-ready.sh against GitHub; the forge I/O is injected here.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");

const restore = isolate();
const X = require("../lib/pm-s3-fixture");
const { P } = X;
after(() => { restore(); });

const TABLE = () => P.load("bin/lib/tracker-fields/expected.js");
const JUDGE = () => P.load("bin/lib/tracker-fields/judge.js");
const REPAIR = () => P.load("skills/migrate-tracker/scripts/repair.js");
const brief = (r) => JSON.stringify(r).slice(0, 600);

const STATUS = { name: "Status", dataType: "SINGLE_SELECT", options: [{ name: "Todo" }, { name: "In Progress" }, { name: "Done" }] };
const FULL = [{ name: "Content Date", dataType: "DATE" }, STATUS, { name: "session-id", dataType: "TEXT" }];
const fieldsOf = (nodes) => ({ ok: true, nodes });
const without = (name) => FULL.filter((f) => f.name !== name);
const kinds = (r) => (r.diagnostics || []).map((d) => d.kind);
function judge(o) {
  const f = JUDGE().judge;
  assert.strictEqual(typeof f, "function", "judge.js exports no judge");
  return f(Object.assign({ fields: fieldsOf(FULL) }, o));
}

caseBegin("expected-field-table", "bin/lib/tracker-fields/expected.js");
test("F1 the table names every field the tracker board needs, with its dataType and options", () => {
  const t = TABLE().EXPECTED_FIELDS;
  assert.ok(Array.isArray(t), "EXPECTED_FIELDS is not an array");
  const shape = t.map((f) => [f.name, f.dataType, (f.options || []).map((o) => (typeof o === "string" ? o : o.name))]);
  assert.deepStrictEqual(shape.sort(), [["Content Date", "DATE", []], ["Status", "SINGLE_SELECT", ["Todo", "In Progress", "Done"]],
    ["session-id", "TEXT", []]].sort());
});
caseEnd();

caseBegin("forge-judge", "bin/lib/tracker-fields/judge.js");
test("J1 a complete board is neither needed nor diagnosed", () => {
  const r = judge({});
  assert.deepStrictEqual([r.needed, r.missing, r.diagnostics], [false, [], []], brief(r));
});
test("J2 only a missing field is NEEDED, and every missing one is named", () => {
  const r = judge({ fields: fieldsOf(without("session-id")) });
  assert.deepStrictEqual([r.needed, r.missing], [true, ["session-id"]], brief(r));
  const two = judge({ fields: fieldsOf(FULL.filter((f) => !["Status", "session-id"].includes(f.name))) });
  assert.deepStrictEqual([two.needed, two.missing.slice().sort()], [true, ["Status", "session-id"]], brief(two));
});
test("J2b Content Date missing alone is NEEDED and named", () => {
  const r = judge({ fields: fieldsOf(without("Content Date")) });
  assert.deepStrictEqual([r.needed, r.missing], [true, ["Content Date"]], brief(r));
});
test("J2c Status missing alone is NEEDED and named", () => {
  const r = judge({ fields: fieldsOf(without("Status")) });
  assert.deepStrictEqual([r.needed, r.missing], [true, ["Status"]], brief(r));
});
test("J3 a dataType mismatch and a missing option are diagnostics, not NEEDED", () => {
  const typed = judge({ fields: fieldsOf(without("session-id").concat([{ name: "session-id", dataType: "SINGLE_SELECT", options: [] }])) });
  assert.strictEqual(typed.needed, false, brief(typed));
  assert.ok(kinds(typed).includes("type-mismatch"), brief(typed));
  const opt = judge({ fields: fieldsOf(without("Status").concat([Object.assign({}, STATUS, { options: STATUS.options.slice(0, 2) })])) });
  assert.strictEqual(opt.needed, false, brief(opt));
  assert.ok(kinds(opt).includes("option-missing"), brief(opt));
});
test("J6 a forge failure is the undecidable diagnostic, never NEEDED", () => {
  const r = judge({ fields: { ok: false, reason: "gh_exec_failed" } });
  assert.strictEqual(r.needed, false, brief(r));
  assert.ok(kinds(r).includes("undecidable"), brief(r));
});
test("J8 needs.js keeps its no-forge contract (no gh call)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pm-judge-needs-"));
  try {
    const before = X.G.calls();
    try { require(path.join(P.ROOT, "skills", "migrate-tracker", "scripts", "needs.js")).needs(root); } catch (_) { /* a judgment error is not the point */ }
    assert.strictEqual(X.G.calls(), before, "needs.js called gh");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
caseEnd();

caseBegin("repair-path", "skills/migrate-tracker/scripts/repair.js");
const NEEDED = { needed: true, missing: ["session-id"], diagnostics: [] };
const CLEAN = { needed: false, missing: [], diagnostics: [] };
const UNDECIDABLE = { needed: false, missing: [], diagnostics: [{ kind: "undecidable", message: "x" }] };
// run(judges, ensureOk) -> {r, calls}: judge answers judges[i] on its i-th call (no backfill is passed since #3205).
function run(judges, ensureOk) {
  const f = REPAIR().repair;
  assert.strictEqual(typeof f, "function", "repair.js exports no repair");
  const calls = [];
  let j = 0;
  const r = f({
    judge: () => { calls.push("judge"); return judges[Math.min(j++, judges.length - 1)]; },
    ensure: () => { calls.push("ensure"); return ensureOk ? { ok: true } : { ok: false, reason: "createProjectV2Field failed" }; },
  });
  return { r, calls };
}
test("R1 NEEDED: prepare, then judge again", () => {
  const { r, calls } = run([NEEDED, CLEAN], true);
  assert.strictEqual(r.ok, true, brief(r));
  assert.deepStrictEqual(calls, ["judge", "ensure", "judge"]);
});
test("R2 a failed preparation fails the step", () => {
  const { r } = run([NEEDED, CLEAN], false);
  assert.strictEqual(r.ok, false, brief(r));
});
test("R3 fail-closed: still missing or undecidable after preparation fails the step", () => {
  for (const again of [NEEDED, UNDECIDABLE]) {
    const { r } = run([NEEDED, again], true);
    assert.strictEqual(r.ok, false, brief(again));
  }
});
test("R6 nothing to repair, or only an undecidable judge, touches nothing", () => {
  for (const j of [CLEAN, UNDECIDABLE, { needed: false, missing: [], diagnostics: [{ kind: "type-mismatch", message: "x" }] }]) {
    const { calls } = run([j], true);
    assert.deepStrictEqual(calls, ["judge"], brief(j));
  }
});
caseEnd();

// ---- #3142 Step 6: the judge reads the board the resolver names (resolveBoard), never one matched by title ----
//   boardFields(repo, timeoutMs, {resolveBoard}) -> no-link {ok:false, noBoard:true}; ambiguous / fetch-failed
//   {ok:false, reason}; resolved -> the field pages of board.projectId. judge({fields:{noBoard}}) -> no-board.
// TL3 gap: the real resolver spawn and the live field query; resolveBoard is injected, gh is the #3142 JSON mock.
const TMP3142 = fs.mkdtempSync(path.join(os.tmpdir(), "f3142-judge-"));
after(() => { fs.rmSync(TMP3142, { recursive: true, force: true }); });
const LOG3142 = path.join(TMP3142, "gh.log");
const MOCKBIN = path.join(TMP3142, "mockbin");
fs.mkdirSync(path.join(TMP3142, "home"));
fs.mkdirSync(MOCKBIN);
const mockSh = path.join(__dirname, "feature-3142-board-resolve", "_gh-mock.sh").replace(/\\/g, "/");
fs.writeFileSync(path.join(MOCKBIN, "gh"), `#!/usr/bin/env bash\nexec bash "${mockSh}" "$@"\n`, { mode: 0o755 });
// with3142Mock(fn) — runs fn with HOME and the #3142 gh mock pinned, then puts back every key it touched,
// so the pm-s3 fixture's own gh mock and HOME stay as the cases above left them.
function with3142Mock(fn, extra) {
  const keys = ["HOME", "USERPROFILE", "PATH", "GH_MOCK_LOG", "GH_MOCK_REPO", "GH_MOCK_LINKED_FILE"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const home = path.join(TMP3142, "home");
  delete process.env.GH_MOCK_LINKED_FILE;
  Object.assign(process.env, { HOME: home, USERPROFILE: home, PATH: MOCKBIN + path.delimiter + process.env.PATH,
    GH_MOCK_LOG: LOG3142, GH_MOCK_REPO: "o/r" }, extra || {});
  fs.writeFileSync(LOG3142, "");
  try { return fn(); } finally {
    for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}
// boardFieldsOf(board) -> boardFields' answer with a synchronous resolveBoard stub (as resolve.js's is) and its calls.
// judgeRepo, and migrate-needs.js after it, call boardFields synchronously: a thenable answer is a failure.
const notThenable = (x) => assert.ok(!x || typeof x.then !== "function", "answer is a Promise; callers are sync");
function boardFieldsOf(board) {
  const calls = [];
  const resolveBoard = (repo, opts) => { calls.push({ repo, opts }); return board; };
  const f = with3142Mock(() => JUDGE().boardFields("o/r", 5000, { resolveBoard }));
  notThenable(f);
  return { f, calls, log: fs.readFileSync(LOG3142, "utf8") };
}
const judgeFields = (f) => JUDGE().judge({ fields: f });
const RESOLVED = { status: "resolved", owner: "o", number: 3, projectId: "PVT_x", fieldIds: {}, candidates: [] };

caseBegin("no-board-diagnostic", "bin/lib/tracker-fields/judge.js");
test("JB1 judge on a no-board answer is not NEEDED and diagnoses no-board", () => {
  const r = judgeFields({ ok: false, noBoard: true, reason: "no-link" });
  assert.strictEqual(r.needed, false, brief(r));
  assert.deepStrictEqual(kinds(r), ["no-board"], brief(r));
  assert.match(r.diagnostics[0].message, /\/migrate-tracker/, brief(r));
});
test("JB2 a plain field read failure stays undecidable", () => {
  const r = judgeFields({ ok: false, reason: "boom" });
  assert.deepStrictEqual(kinds(r), ["undecidable"], brief(r));
});
caseEnd();

caseBegin("board-from-resolver", "bin/lib/tracker-fields/judge.js");
test("JB3 no-link is noBoard and reaches judge as no-board", () => {
  const { f, calls } = boardFieldsOf({ status: "no-link", candidates: [] });
  assert.strictEqual(calls.length, 1, `resolveBoard not consulted: ${brief(f)}`);
  assert.strictEqual(calls[0].repo, "o/r");
  assert.strictEqual(calls[0].opts && calls[0].opts.noCacheRead, true, "the judge path must not read the cache");
  assert.deepStrictEqual([f.ok, f.noBoard], [false, true], brief(f));
  assert.deepStrictEqual(kinds(judgeFields(f)), ["no-board"]);
});
test("JB4 ambiguous is undecidable and names the candidates", () => {
  const { f } = boardFieldsOf({ status: "ambiguous", candidates: ["o#3", "o#4"] });
  assert.strictEqual(f.ok, false, brief(f));
  assert.ok(!f.noBoard, brief(f));
  assert.match(String(f.reason), /ambiguous.*o#3.*o#4/, brief(f));
  assert.deepStrictEqual(kinds(judgeFields(f)), ["undecidable"]);
});
test("JB5 fetch-failed is undecidable", () => {
  const { f, calls } = boardFieldsOf({ status: "fetch-failed", reason: "timeout", candidates: [] });
  assert.strictEqual(calls.length, 1, `resolveBoard not consulted: ${brief(f)}`);
  assert.strictEqual(f.ok, false, brief(f));
  assert.ok(!f.noBoard, brief(f));
  assert.deepStrictEqual(kinds(judgeFields(f)), ["undecidable"]);
});
test("JB6 resolved reads the fields of the resolved board without a title lookup", () => {
  const { f, log } = boardFieldsOf(RESOLVED);
  assert.strictEqual(f.ok, true, brief(f));
  assert.deepStrictEqual(f.nodes.map((x) => x.name).sort(), ["Content Date", "Status", "session-id"], brief(f));
  assert.ok(/projectId=PVT_x/.test(log), `field query not aimed at the resolved board: ${log.slice(0, 400)}`);
  assert.ok(!/^project list/m.test(log), `title lookup still made: ${log.slice(0, 400)}`);
});
caseEnd();

caseBegin("judge-repo-stays-sync", "bin/lib/tracker-fields/judge.js");
// migrate-needs.js calls judgeRepo(repo) synchronously with no injection; the default resolver must keep it sync.
// The mock repo links no board, so the real resolver answers no-link and the judge diagnoses no-board.
test("JB7 judgeRepo with the default resolver returns a plain answer, not a Promise", () => {
  const r = with3142Mock(() => JUDGE().judgeRepo("o/r", { timeoutMs: 5000, entries: [] }));
  notThenable(r);
  assert.strictEqual(typeof r.needed, "boolean", brief(r));
  assert.ok(Array.isArray(r.diagnostics), brief(r));
  assert.deepStrictEqual(kinds(r), ["no-board"], brief(r));
});
// The repo links one open board PVT_lnk: the real resolver (node -> bash) must name it, and the field query must aim at it.
test("JB8 boardFields with the default resolver queries the fields of the linked board's id", () => {
  const linked = path.join(TMP3142, "linked.json");
  fs.writeFileSync(linked, JSON.stringify({ nodes: [{ id: "PVT_lnk", number: 5, closed: false, owner: { login: "o" } }],
    pageInfo: { hasNextPage: false, endCursor: null } }));
  const f = with3142Mock(() => JUDGE().boardFields("o/r", 5000), { GH_MOCK_LINKED_FILE: linked });
  notThenable(f);
  const log = fs.readFileSync(LOG3142, "utf8");
  assert.ok(/projectsV2/.test(log), `the resolver did not ask for the linked boards: ${log.slice(0, 400)}`);
  assert.strictEqual(f.ok, true, brief(f));
  assert.ok(/fields\(/.test(log) && /projectId=PVT_lnk/.test(log), `field query not aimed at PVT_lnk: ${log.slice(0, 600)}`);
  assert.ok(!/^project list/m.test(log), `title lookup still made: ${log.slice(0, 400)}`);
});
caseEnd();
