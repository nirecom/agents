"use strict";
// tests/hooks/feature-3056-pm-level-budget.js
// Tests: hooks/pm-session/promote.js
// Tags: TL2, scope:issue-specific, pm-session, pm-level, hook-budget, qcd-kpi, issue-3228, fail-open
// #3056 plan step 9 (i) and (iii): /pm-promote --all over 50 PMs (explicit records, marks and losing records mixed)
// ends before the budget's checkDeadline; with the check deadline already spent, the promote stops as a
// failure before the hook deadline and writes no own record.
// TL3 gap: plan step 9 (ii), the real-clock medians on the development host (N = 1, 5, 20, 50), is measured by hand
// and recorded in the PR body; it is not asserted here.

const { isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "pm-level-budget-"));
const savedCwd = process.cwd();
process.chdir(neutral);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(neutral, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); fs.rmSync(neutral, { recursive: true, force: true }); restore(); });

const F = require(path.join(__dirname, "feature-3056-pm-level", "fixture.js"));
const { P, rec, seed, world, promote, ok, refused, pml2Raw, winner } = F;
const budgetMod = () => require(path.join(P.ROOT, "hooks", "pm-session", "budget.js"));

// crowd(n) -> n other PMs: every third an explicit pair that loses, every third a mark, the rest a fresh record.
function crowd(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const kind = i % 3;
    const r = kind === 0 ? rec({ "o/x": i + 1, [`o/b${i}`]: i + 1 }) : kind === 1 ? rec({}, [i + 1, [`o/b${i}`]]) : rec({ [`o/b${i}`]: i + 2 });
    out.push(seed(`PM-n${i}`, r));
  }
  return out;
}

test("B1 (i) /pm-promote --all over 50 PMs ends before checkDeadline", () => world(() => {
  const others = crowd(50);
  const c = seed("PM-c");
  const startedAt = Date.now();
  const budget = budgetMod().createHookBudget({ startedAt });
  const r = promote(c.sid, "--all", { budget });
  const end = Date.now();
  ok(r);
  assert.ok(end < budget.checkDeadline(), `took ${end - startedAt}ms, past checkDeadline ${budget.checkDeadline() - startedAt}ms`);
  for (const o of others) assert.strictEqual(pml2Raw(o.sid), undefined, o.name);
  assert.strictEqual(winner("o/x"), c.id);
}));

test("B2 (iii) a spent check deadline stops the promote as a failure before the hook deadline; no own record", () => world(() => {
  const others = crowd(6);
  const c = seed("PM-c");
  // A virtual start 5200 ms ago: checkDeadline (start + 5100) has passed, the hook deadline (start + 9000) has not.
  const startedAt = Date.now() - 5200;
  const budget = budgetMod().createHookBudget({ startedAt, now: Date.now });
  const before = others.map((o) => pml2Raw(o.sid));
  const r = promote(c.sid, "--all", { budget });
  const end = Date.now();
  refused(r, /\/pm-promote/);
  assert.ok(end < budget.hookDeadlineAt, `ran ${end - budget.hookDeadlineAt}ms past the hook deadline`);
  assert.strictEqual(pml2Raw(c.sid), undefined);
  const stripped = others.filter((o, i) => JSON.stringify(pml2Raw(o.sid)) !== JSON.stringify(before[i]) && F.notices(o.sid).length > 0);
  assert.strictEqual(stripped.length, 0, `a write went out after the deadline: ${stripped.map((o) => o.name)}`);
}));

// #3228 p3-9 / p3-10 (5): a promote from PML1 to PML2 shows the whole PML2 delta, then one KPI list line; it shows no
// QCD-KPI ledger row and no pointer. With the KPI set unreadable the list line is left out and the promote still passes.
const B = require(path.join(__dirname, "feature-3056-pm-level", "budget-world.js"));
const LATEST = require(path.join(P.ROOT, "bin", "lib", "qcd-kpi", "set")).shippedSets().pop();
const LIST = `KPIs (v${LATEST.version}): ${LATEST.kpis.map((k) => k.id).join(" ")} — read with \`bin/qcd-kpi show\``;
const DELTA = B.sectionLines("PML2 delta", "Session start");
let ledgerN = 0;
// promoteWith(pml2, opts) -> the promote's context lines, under a ledger of 6 HARD + 24 SOFT broken rows and the real md;
// opts.unreadableSets makes fs.readdirSync of bin/lib/qcd-kpi/sets throw for the call.
function promoteWith(pml2, opts) {
  const o = opts || {};
  const dir = path.join(neutral, `ledger-${++ledgerN}`);
  fs.mkdirSync(path.join(dir, "logs"), { recursive: true });
  fs.writeFileSync(path.join(dir, "logs", "qcd-kpi-ledger.jsonl"), B.ledgerRows(B.bigLedgerSpec()).map((x) => JSON.stringify(x)).join("\n") + "\n");
  const saved = { st: process.env.AGENTS_STATE_DIR, md: process.env[B.W8.MD_ENV], rd: fs.readdirSync };
  process.env.AGENTS_STATE_DIR = dir;
  process.env[B.W8.MD_ENV] = B.W8.SSOT_MD;
  if (o.unreadableSets) {
    fs.readdirSync = function (p, ...rest) {
      if (typeof p === "string" && /[\\/]bin[\\/]lib[\\/]qcd-kpi[\\/]sets$/.test(path.resolve(p))) throw Object.assign(new Error("EACCES (test)"), { code: "EACCES" });
      return saved.rd.call(fs, p, ...rest);
    };
  }
  try {
    const a = seed("PM-p3", pml2, { issues: [9401, 9402] });
    const r = promote(a.sid, "--repo x");
    ok(r);
    return r.context.split("\n");
  } finally {
    fs.readdirSync = saved.rd;
    for (const [k, v] of [["AGENTS_STATE_DIR", saved.st], [B.W8.MD_ENV, saved.md]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

test("B3 #3228 p3-9: PML1 -> PML2 shows every PML2 delta line, then one KPI list line after them", () => world(() => {
  const lines = promoteWith(undefined);
  const at = DELTA.map((l) => lines.indexOf(l));
  assert.ok(at.every((i) => i >= 0), `delta lines missing: ${DELTA.filter((l, k) => at[k] < 0).map((l) => l.slice(0, 60)).join(" | ")}`);
  assert.strictEqual(lines.filter((l) => l === LIST).length, 1, lines.slice(-4).join("\n"));
  assert.ok(lines.indexOf(LIST) > Math.max(...at), "the list line is not after the PML2 delta");
}));
// #3056 p3 S1 replaces the #3228 p3-10 expectation (no QCD-KPI row on promote): route-table row 6 delivers the full
// duties, so the promote's part 0 carries the QCD-KPI minimal form (every HARD row) and announces parts 1..n; the SOFT
// rows ride the parts. Still no pointer (the parts were queued).
test("B3 #3056 S1 (was #3228 p3-10): PML1 -> PML2 part 0 shows every HARD QCD-KPI row, no SOFT row, the parts notice and no pointer", () => world(() => {
  const lines = promoteWith(undefined);
  const hard = B.bigLedgerSpec().filter((r) => r[1] === "HARD").map((r) => r[0]);
  // #3228 header forms: `[qcd-kpi]` (pml1) or `[qcd-kpi qcd_max_fixer_sessions=…]` (pml2, the census header).
  assert.ok(lines.some((l) => /^\[qcd-kpi[ \]]/.test(l)), `no QCD-KPI header in part 0: ${lines.slice(-8).join(" | ")}`);
  for (const id of hard) assert.ok(lines.some((l) => l.startsWith(`${id} HARD `)), `part 0 lacks the HARD row ${id}`);
  assert.ok(!lines.some((l) => /^kpi-soft-\d+ SOFT /.test(l)), "a SOFT ledger row in part 0 (it belongs to the parts)");
  assert.ok(lines.some((l) => /parts 1\.\.\d+ \(set=[0-9a-f]{12}\)/.test(l)), `no parts notice in part 0: ${lines.slice(-4).join(" | ")}`);
  assert.ok(!lines.includes(B.POINTER), "pointer line in the promote output");
}));
test("B3 #3228 p3-9: an unreadable KPI set leaves the list line out; the promote and its delta still go through", () => world(() => {
  const lines = promoteWith(undefined, { unreadableSets: true });
  assert.ok(!lines.some((l) => l.startsWith("KPIs (")), "a list line from an unreadable set");
  assert.ok(DELTA.every((l) => lines.includes(l)), "the PML2 delta went missing");
}));
test("B3 #3228 p3-9 counterpart: a PML2 -> PML2 promote shows no delta and no list line", () => world(() => {
  const lines = promoteWith(F.rec({ "o/y": 1 }));
  assert.ok(!lines.includes(LIST), lines.join("\n").slice(0, 400));
  assert.ok(!lines.includes(DELTA[0]), "a delta for a PM already PML2");
}));
