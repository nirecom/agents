#!/usr/bin/env node
"use strict";
// Tests: bin/lib/audit-test-debt/generation.js
// Tags: TL1, TL2, scope:issue-specific, test-debt, audit, generation, delta, calendar-days
// #3291 D4 / D3 / D6 / D9 — which run a scheduled test debt audit is: a new full generation, the rest of a running one,
// or a delta run. Pure decisions are TL1; originUsable runs real git on a temp repo (TL2).
// TL3 gap: a real scheduled audit across a DST switch and a real merged-and-deleted audit branch on a forge are not run here.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const S = require("./feature-2488-audit-test-debt/_shared");
const D = require("./feature-2488-audit-test-debt/_delta");
// Assumed interface (the detail plan names none for generation.js). full record = {mode, started (epoch s, Number),
// startHead, state: running|done, doneHead: <sha>|"none"}.
//   calendarDays(fromEpoch, toEpoch) -> local calendar days between; decideMode({full, record, originUsable,
//   runStartEpoch, head}) -> {mode: full|delta, fresh, full}; pickRecord({tip, lastMarker}) -> {record, origin};
//   readLastMarker(file) -> {head, complete, notRun, full}|null; originUsable({git, cwd, sha}) -> Boolean;
//   completeGeneration({planPaths, runSeen, observed, full, head}) -> the record after this run (D9).

const restore = isolate();
after(() => { S.cleanup(); restore(); });

const G = () => S.lib("generation");
const H0 = "a".repeat(40);
const H1 = "b".repeat(40);
const HEAD = "c".repeat(40);
const DAY = 86400;
// local(y, m, d, hh, mm) -> epoch seconds of that local wall-clock time.
const local = (y, m, d, hh = 12, mm = 0) => Math.floor(new Date(y, m - 1, d, hh, mm, 0).getTime() / 1000);
const rec = (over = {}) => Object.assign({ mode: "full", started: local(2026, 3, 1), startHead: H0, state: "done", doneHead: H0 }, over);

caseBegin("calendar-days-counts-local-dates", "bin/lib/audit-test-debt/generation.js");
test("calendarDays: 23:59 to 00:01 the next local day is 1; same day is 0; 6 and 7 days apart (table)", () => {
  const rows = [
    [local(2026, 3, 1, 23, 59), local(2026, 3, 2, 0, 1), 1],
    [local(2026, 3, 1, 0, 1), local(2026, 3, 1, 23, 59), 0],
    [local(2026, 3, 1, 23, 0), local(2026, 3, 7, 1, 0), 6],
    [local(2026, 3, 1, 23, 0), local(2026, 3, 8, 0, 30), 7],
    [local(2026, 12, 28), local(2027, 1, 4), 7],
  ];
  for (const [a, b, want] of rows) assert.equal(G().calendarDays(a, b), want, `${new Date(a * 1000)} -> ${new Date(b * 1000)}`);
});
test("calendarDays: a span over the spring and autumn DST switch months still counts whole dates", () => {
  assert.equal(G().calendarDays(local(2026, 3, 25, 0, 30), local(2026, 4, 1, 0, 30)), 7);
  assert.equal(G().calendarDays(local(2026, 10, 22, 23, 30), local(2026, 10, 28, 23, 30)), 6);
});
caseEnd();

caseBegin("decide-mode-transition-table", "bin/lib/audit-test-debt/generation.js");
const now = local(2026, 3, 7, 2, 0);
const fresh = (doneHead) => ({ mode: "full", started: now, startHead: HEAD, state: "running", doneHead });
test("decideMode row 1: --full starts a new generation even while one is running; Done-Head is inherited", () => {
  const r = G().decideMode({ full: true, record: rec({ state: "running", doneHead: H1 }), originUsable: true, runStartEpoch: now, head: HEAD });
  assert.deepEqual(r, { mode: "full", fresh: true, full: fresh(H1) });
});
test("decideMode row 2: no record starts a new generation with Done-Head none", () => {
  const r = G().decideMode({ full: false, record: null, originUsable: false, runStartEpoch: now, head: HEAD });
  assert.deepEqual(r, { mode: "full", fresh: true, full: fresh("none") });
});
test("decideMode row 2: a record whose delta origin is unusable starts a new generation, Done-Head inherited", () => {
  const r = G().decideMode({ full: false, record: rec({ started: now - DAY }), originUsable: false, runStartEpoch: now, head: HEAD });
  assert.deepEqual(r, { mode: "full", fresh: true, full: fresh(H0) });
});
test("decideMode row 3: a running record continues its generation unchanged, Audit-Mode full", () => {
  const old = rec({ state: "running", started: now - 20 * DAY, doneHead: "none" });
  const r = G().decideMode({ full: false, record: old, originUsable: true, runStartEpoch: now, head: HEAD });
  assert.deepEqual(r, { mode: "full", fresh: false, full: Object.assign({}, old, { mode: "full" }) });
});
test("decideMode row 4: a done record started 7 local days ago (just past midnight) starts a new generation", () => {
  const started = local(2026, 2, 28, 23, 50);
  const r = G().decideMode({ full: false, record: rec({ started, mode: "delta" }), originUsable: true, runStartEpoch: local(2026, 3, 7, 0, 5), head: HEAD });
  assert.equal(r.mode, "full");
  assert.equal(r.fresh, true);
  assert.equal(r.full.started, local(2026, 3, 7, 0, 5));
  assert.equal(r.full.startHead, HEAD);
  assert.equal(r.full.state, "running");
  assert.equal(r.full.doneHead, H0, "Done-Head inherited from the previous record");
});
test("decideMode row 5: a done record 6 local days old (6 d 23 h of wall time) is a delta run copying the 5 trailers", () => {
  const started = local(2026, 3, 1, 0, 30);
  const old = rec({ started, mode: "full" });
  const r = G().decideMode({ full: false, record: old, originUsable: true, runStartEpoch: local(2026, 3, 7, 23, 30), head: HEAD });
  assert.deepEqual(r, { mode: "delta", fresh: false, full: Object.assign({}, old, { mode: "delta" }) });
});
caseEnd();

caseBegin("pick-record-tip-then-last-marker", "bin/lib/audit-test-debt/generation.js");
const marker = (head, full) => ({ head, complete: true, notRun: 0, full });
test("pickRecord: the tip's full record and Audit-Head win over last-marker", () => {
  const r = G().pickRecord({ tip: marker(H1, rec({ doneHead: H1 })), lastMarker: marker(H0, rec()) });
  assert.deepEqual(r, { record: rec({ doneHead: H1 }), origin: H1 });
});
test("pickRecord: an old tip without the new trailers (full null) takes last-marker's record, the tip's Audit-Head", () => {
  const r = G().pickRecord({ tip: marker(H1, null), lastMarker: marker(H0, rec()) });
  assert.deepEqual(r, { record: rec(), origin: H1 });
});
test("pickRecord: a deleted branch (no tip) with only last-marker takes both from last-marker", () => {
  assert.deepEqual(G().pickRecord({ tip: null, lastMarker: marker(H0, rec()) }), { record: rec(), origin: H0 });
});
test("pickRecord: neither tip nor last-marker -> no record, no origin", () => {
  assert.deepEqual(G().pickRecord({ tip: null, lastMarker: null }), { record: null, origin: null });
});
caseEnd();

caseBegin("audit-deleted-branch-uses-last-marker", "bin/lib/audit-test-debt/generation.js");
// deletedBranchRepo(withMarker) — deltaRepo whose audit branch is deleted on origin; withMarker: last-marker holds h0's done record.
const deletedBranchRepo = (withMarker) => {
  const f = D.deltaRepo();
  S.sh(f.bare, "branch", "-D", D.BRANCH);
  D.observeAll(f, ["tests/a.sh", "tests/b.sh"]);
  if (withMarker) fs.writeFileSync(f.p.lastMarker, `${D.trailers({ head: f.h0, complete: "yes", started: f.started })}\n`);
  return f;
};
test("audit: with the audit branch deleted, last-marker's done record and Audit-Head make a delta run from it", () => {
  const f = deletedBranchRepo(true);
  const tan = D.logTan(["tests/a.sh", "tests/b.sh"]);
  const seen = [];
  const r = D.runAudit(f, { tan, dryRun: true, selectLaunch: (req) => { seen.push(req); return { status: 0, stdout: "tests/b.sh\n", stderr: "", signal: null }; } });
  const ctx = `${r.error || ""}\n${r.lines.join("\n")}`;
  assert.equal(r.code, 0, ctx);
  assert.ok(r.lines.some((l) => l.startsWith(`delta run from ${S.short(f.h0)}`)), ctx);
  assert.equal(seen.length, 1, ctx);
  assert.ok(seen[0].args.includes(f.h0), `origin = last-marker's Audit-Head: ${JSON.stringify(seen[0].args)}`);
  assert.deepEqual(D.ran(tan), ["tests/b.sh"], ctx);
});
test("audit: with the audit branch deleted and no last-marker, a new full generation runs the whole plan", () => {
  const f = deletedBranchRepo(false);
  const tan = D.logTan(["tests/a.sh", "tests/b.sh"]);
  const r = D.runAudit(f, { tan, dryRun: true, selectLaunch: D.noLaunch });
  const ctx = `${r.error || ""}\n${r.lines.join("\n")}`;
  assert.equal(r.code, 0, ctx);
  assert.ok(r.lines.some((l) => l.startsWith("full generation (new)")), ctx);
  assert.deepEqual(D.ran(tan), ["tests/a.sh", "tests/b.sh"], ctx);
});
caseEnd();

caseBegin("read-last-marker-parses-trailers", "bin/lib/audit-test-debt/generation.js");
const TRAILERS = (over = {}) => {
  const t = Object.assign({ "Audit-Head": H0, "Audit-Complete": "no", "Audit-Not-Run": "3", "Audit-Mode": "full",
    "Audit-Full-Started": "1772000000", "Audit-Full-Start-Head": H0, "Audit-Full-State": "running", "Audit-Full-Done-Head": "none" }, over);
  return Object.entries(t).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v}`).join("\n") + "\n";
};
const writeMarker = (text) => { const f = path.join(S.tmpDir("last-marker"), "last-marker"); fs.writeFileSync(f, text); return f; };
test("readLastMarker: all eight trailers -> head, complete, notRun and the full record", () => {
  assert.deepEqual(G().readLastMarker(writeMarker(TRAILERS())), { head: H0, complete: false, notRun: 3,
    full: { mode: "full", started: 1772000000, startHead: H0, state: "running", doneHead: "none" } });
});
test("readLastMarker: a missing file -> null", () => {
  assert.equal(G().readLastMarker(path.join(S.tmpDir("no-marker"), "last-marker")), null);
});
test("readLastMarker: a broken or missing new trailer keeps head/complete and reads full as null (table)", () => {
  for (const over of [{ "Audit-Full-State": "maybe" }, { "Audit-Mode": null }, { "Audit-Full-Started": "soon" },
    { "Audit-Full-Done-Head": "xyz" }, { "Audit-Full-Start-Head": "123" }]) {
    const m = G().readLastMarker(writeMarker(TRAILERS(over)));
    assert.ok(m, JSON.stringify(over));
    assert.equal(m.head, H0, JSON.stringify(over));
    assert.equal(m.full, null, JSON.stringify(over));
  }
});
caseEnd();

caseBegin("origin-usable-needs-a-resolvable-ancestor", "bin/lib/audit-test-debt/generation.js");
test("originUsable: an ancestor of HEAD is usable; a side commit, an unknown sha and null are not (table)", () => {
  const repo = S.newRepo("origin");
  const c0 = S.commit(repo, { "a.txt": "0\n" }, "c0");
  S.sh(repo, "checkout", "-q", "-b", "side");
  const side = S.commit(repo, { "s.txt": "s\n" }, "side");
  S.sh(repo, "checkout", "-q", "main");
  const c1 = S.commit(repo, { "a.txt": "1\n" }, "c1");
  const rows = [[c0, true], [c1, true], [side, false], ["0".repeat(40), false], [null, false]];
  for (const [sha, want] of rows) assert.equal(G().originUsable({ git: S.realGit, cwd: repo, sha }), want, String(sha));
});
caseEnd();

caseBegin("complete-generation-marks-done", "bin/lib/audit-test-debt/generation.js");
const started = 1772000000;
const obs = (rows) => new Map(rows.map(([p, epoch]) => [p, { sha: H0, epoch }]));
test("completeGeneration: every plan path seen this run or observed since Full-Started -> state done, Done-Head = HEAD", () => {
  const full = rec({ state: "running", started, doneHead: "none" });
  const r = G().completeGeneration({ planPaths: ["t/a", "t/b", "t/c"], runSeen: new Set(["t/a"]),
    observed: obs([["t/b", started], ["t/c", started + 9]]), full, head: HEAD });
  assert.deepEqual(r, Object.assign({}, full, { state: "done", doneHead: HEAD }));
});
test("completeGeneration: a path observed only before Full-Started keeps the generation running", () => {
  const full = rec({ state: "running", started, doneHead: H1 });
  const r = G().completeGeneration({ planPaths: ["t/a", "t/b"], runSeen: new Set(["t/a"]), observed: obs([["t/b", started - 1]]),
    full, head: HEAD });
  assert.deepEqual(r, full);
});
caseEnd();
