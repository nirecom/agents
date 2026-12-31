"use strict";
// Tests: hooks/pm-session/routes.js, hooks/pm-session/writer.js, hooks/pm-session/writer-common.js, hooks/pm-session/inherit.js, hooks/pm-session/promote.js, hooks/lib/pm-instructions/delivery.js, hooks/pm-duties-slot.js, hooks/pm-duties-slot/gate.js, hooks/pm-duties-slot/emit.js, hooks/lib/pm-instructions/parts.js, hooks/conv-lang-reinject.js, hooks/session-start.js, hooks/session-start-followup.js, hooks/post-compact.js
// Tags: TL2, scope:issue-specific, pm-level, pm-session, pm-instructions, hook-output-budget, pm-duties-delivery, pm-duties-slot, route-table, coverage, issue-3056
// #3056 p3 Step 7 / S2: one case per route-table row (feature-3056-pm-level/route-table.js) x timing. A row whose event
// delivers the duties runs the body hook and slots 1..N on the same input and asserts the full duties from that one
// event (no drain); rows 3 / 9 / 12 / (a) deliver through the queue and are asserted over the drained reinject runs, and
// so does row 6 (/pm-promote is no slot event: part 0 in the UPS, parts 1..n from the drain, every slot silent).
// The writer rows (4 / 5 / 6 / 11) run the slots before and after the write and need the same bytes. The coverage
// cases fail when a ROUTES id, a write site or a NAMES entry has no row. The (b) destination asserts live in
// feature-3056-pm-level-handover.js.
// TL3 gap: a real Claude Code host (V11b /clear lineage, live additionalContext, hook order of one event) is Step 10.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "pm-level-routes-"));
const savedCwd = process.cwd();
process.chdir(TMP);
const TRANS = path.join(TMP, "transcripts");
const HOME = path.join(TMP, "home");
const CFG = path.join(TMP, "cfg");
for (const d of [TRANS, HOME, CFG]) fs.mkdirSync(d);
// The spawned UserPromptSubmit hook fetches the PM issue's title through the home's github origin; Windows spawn never
// finds the extensionless fake gh, so the real gh would run. An unregistered tracker (stub) keeps gh out of the hooks.
fs.writeFileSync(path.join(CFG, ".env"), "FORGE_TRACKER=none\n");
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = TRANS;
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => { process.chdir(savedCwd); fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 3 }); restore(); });

const F = require(path.join(__dirname, "feature-3056-pm-level", "fixture.js"));
const { ROWS } = require(path.join(__dirname, "feature-3056-pm-level", "route-table.js"));
const { make } = require(path.join(__dirname, "feature-3056-pm-level-routes", "api.js"));
const { ROUTE_IDS, PM_WRITE_SITES, unpinnedPmWrites, sitesOf } = require(path.join(__dirname, "feature-3056-pm-level-routes", "sites.js"));
const { makeApi, EXPECT } = make({ TMP, TRANS, HOME, CFG });
const ROOT = F.P.ROOT;
const load = (rel) => require(path.join(ROOT, rel));
const SAME_EVENT = new Set(["full-duties", "pml1-full-duties"]);

// settle(api, res, first, slots, expect) -> res with first / slots / rest / all. A same-event full delivery (slots run)
// is judged on the body and the slots alone; every other expectation also takes the drained reinject runs.
function settle(api, res, first, slots, expect) {
  const sameEvent = slots !== undefined && SAME_EVENT.has(expect);
  const rest = sameEvent ? [] : api.drain(res.sid);
  if (res.firstFrom === "drain") first = rest.shift() || "";
  return Object.assign(res, { first, slots, rest, all: [first].concat(slots || [], rest).join("\n") });
}
// compactEvent(api, sid) -> {first, slots} of SessionStart(compact): the body hook and slots 1..N on one input.
const compactEvent = (api, sid) => ({ first: api.sessionStart(sid, "compact"), slots: api.slots(api.ssIn(sid, "compact")) });

function runRow(row, timing) {
  return F.world(() => {
    const api = makeApi();
    const res = row.drive(api, timing);
    res.routeFirst = res.first || "";
    let ev = { first: res.routeFirst, slots: res.slots };
    let expect = row.expect;
    if (timing === "compaction-after-route") {
      EXPECT[row.expect](settle(api, Object.assign({}, res), ev.first, ev.slots, row.expect), api);
      ev = compactEvent(api, res.sid);
      expect = row.afterCompact;
    } else if (row.compacts && timing === "compaction") {
      ev = compactEvent(api, res.sid);
      expect = row.compactExpect || expect;
    }
    settle(api, res, ev.first, ev.slots, expect);
    EXPECT[expect](res, api);
    if (row.check) row.check(api, res);
  });
}

const timingsOf = (row) => (row.compacts ? ["session-start", "compaction"] : ["route"]).concat(row.afterCompact ? ["compaction-after-route"] : []);
caseBegin("pm-level-route-table-rows", "hooks/pm-session/writer.js");
for (const row of ROWS) {
  for (const timing of timingsOf(row)) {
    const expect = timing === "compaction-after-route" ? `${row.expect} then ${row.afterCompact}` : row.expect;
    test(`row ${row.id} [${timing}]: ${expect}`, () => runRow(row, timing));
  }
}
caseEnd();

caseBegin("pm-level-route-refused-command", "hooks/pm-duties-slot.js");
test("a refused /pm-init (invalid PM name): the slots print parts marked valid only with part 0, the writer prints no part 0", () => F.world(() => {
  const api = makeApi();
  api.ledger(true);
  const sid = api.fresh();
  const args = `bad_name! #${9850 + api.n} refused`;
  const r = api.around(api.upsIn(sid, "pm-init", args), () => api.writer(sid, "pm-init", args, { raw: true }));
  F.refused(r.value, /usage: \/pm-init/);
  assert.ok(!api.readPm(sid), "fixture: the refused /pm-init wrote no PM");
  const res = { sid, first: r.value.context || "", slots: r.slots, rest: [] };
  res.all = [res.first].concat(res.slots).join("\n");
  EXPECT["parts-without-part0"](res, api);
}));
caseEnd();

const routesModule = () => {
  const m = load("hooks/pm-session/routes.js");
  const R = m.ROUTES || m;
  assert.ok(R && typeof R === "object", "hooks/pm-session/routes.js exports no ROUTES object");
  return R;
};

caseBegin("pm-level-route-table-coverage", "hooks/pm-session/routes.js");
test("(i) ROUTES lists exactly the p3 route ids, and each id is in exactly one row", () => {
  const ROUTES = routesModule();
  assert.deepStrictEqual(Object.values(ROUTES).slice().sort(), ROUTE_IDS.slice().sort(), "ROUTES values");
  const owner = new Map();
  for (const row of ROWS) for (const id of row.routes) {
    assert.ok(ROUTE_IDS.includes(id), `row ${row.id} names an unknown route ${id}`);
    assert.ok(!owner.has(id), `route ${id} is in rows ${owner.get(id)} and ${row.id}`);
    owner.set(id, row.id);
  }
  for (const id of Object.values(ROUTES)) assert.ok(owner.has(id), `ROUTES id ${id} has no route-table row`);
});
test("(ii) every PM-role / level write site in hooks/pm-session carries ROUTES.<id>, counted as the table's sites", () => {
  const ROUTES = routesModule();
  const { refs, bad } = sitesOf(ROUTES);
  assert.deepStrictEqual(bad, [], "write sites outside the route registry");
  const want = new Map();
  for (const row of ROWS) {
    const got = new Map();
    for (const [k, c] of refs) { const [file, id] = k.split("|"); if (row.routes.includes(id)) got.set(file, (got.get(file) || 0) + c); }
    assert.deepStrictEqual(Object.fromEntries(got), row.sites, `row ${row.id}: ROUTES refs per file`);
    for (const id of row.routes) want.set(id, true);
  }
  for (const k of refs.keys()) assert.ok(want.has(k.split("|")[1]), `a write site ${k} belongs to no row`);
});
test("(v) the `<x>.pm = ` PM-record writes in hooks/pm-session are exactly the pinned sites per file", () => {
  const { pmWrites } = sitesOf(routesModule());
  assert.deepStrictEqual(unpinnedPmWrites(pmWrites, PM_WRITE_SITES), [], "a PM-record write site was added or removed; give a new one a route-table row, then pin it");
});
test("(v) the site scan counts a new `rec.pm = x` write, which the pin then reports", () => {
  const dir = fs.mkdtempSync(path.join(TMP, "pm-writes-"));
  fs.writeFileSync(path.join(dir, "writer.js"), "function a(rec, pm) { rec.pm = pm; }\nfunction b(rec, pm) { rec.pm = pm; }\nconst same = (x, y) => x.pm === y.pm;\n");
  fs.writeFileSync(path.join(dir, "adopt.js"), "function adopt(rec, x) {\n  // rec.pm = old; (a comment is no site)\n  rec.pm = x;\n  rec.pm.pml2 = null;\n}\n");
  const { pmWrites } = sitesOf({}, dir);
  assert.deepStrictEqual(Object.fromEntries(pmWrites), { "writer.js": 2, "adopt.js": 1 }, "`.pm =` sites counted (comparisons, comments and `.pm.<key> =` excluded)");
  const drift = unpinnedPmWrites(pmWrites, { "writer.js": 2 });
  assert.deepStrictEqual(drift, ["adopt.js: 1 `.pm =` sites, pinned 0"], JSON.stringify(drift));
});
test("(iv) the site scan flags a direct assignment_log write in writer-common.js outside logAssignment and a direct level write", () => {
  const dir = fs.mkdtempSync(path.join(TMP, "sites-"));
  fs.writeFileSync(path.join(dir, "writer-common.js"), [
    "function logAssignment(rec, o) { rec.pm.assignment_log = (rec.pm.assignment_log || []).concat([o]); }",
    "function writePml2(rec, pml2, o) { rec.pm.pml2 = pml2; }",
    "function sneak(rec) { rec.pm.assignment_log.push({ op: \"x\" }); }",
  ].join("\n"));
  fs.writeFileSync(path.join(dir, "promote.js"), [
    "logAssignment(rec, { route: ROUTES.init });",
    "writePml2(rec, next, { route: ROUTES.promotePml2 });",
    "function a(pm, pml2) { pm.pml2 = pml2; }",
    "function b(me, rec) { const pm = Object.assign({}, me.pm, { pml2: rec }); return pm; }",
  ].join("\n"));
  const { refs, bad } = sitesOf({ init: "init", promotePml2: "promote-pml2" }, dir);
  assert.deepStrictEqual(Object.fromEntries(refs), { "promote.js|init": 1, "promote.js|promote-pml2": 1 }, "sanctioned calls counted");
  const at = (f, line, kind) => bad.some((b) => b.startsWith(`${f}:${line} `) && b.includes(kind));
  assert.ok(at("writer-common.js", 3, "assignment_log"), `writer-common.js outside logAssignment: ${JSON.stringify(bad)}`);
  assert.ok(at("promote.js", 3, "PM level") && at("promote.js", 4, "PM level"), `direct level writes: ${JSON.stringify(bad)}`);
  assert.ok(!bad.some((b) => /^writer-common\.js:[12] /.test(b)), `a write inside a wrapper was flagged: ${JSON.stringify(bad)}`);
  assert.strictEqual(bad.length, 3, JSON.stringify(bad));
});
test("(iii) every NAMES entry (PM_STATE_SKILLS included) has a route-table row", () => {
  const { NAMES, PM_STATE_SKILLS } = load("hooks/pm-session/names.js");
  const covered = new Set(ROWS.flatMap((r) => r.names));
  for (const n of NAMES.concat(PM_STATE_SKILLS)) assert.ok(covered.has(n), `NAMES entry ${n} has no route-table row`);
});
caseEnd();
