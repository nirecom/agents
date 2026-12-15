"use strict";
// tests/hooks/feature-3056-pm-level-promote-context.js
// Tests: hooks/pm-session/promote.js, hooks/pm-session/writer.js
// Tags: TL2, scope:issue-specific, pm-session, pm-level, hook-output-budget, issue-3056
// #3056 T2 (promote / demote paths): PM duties reach the model per trigger. A promote that takes a PML1 PM to PML2 adds
// the PML2 delta block (no QCD-KPI block) to its context; a demote that takes a PML2 PM to PML1 adds the fixed PML1_NOW
// sentence; a promote / demote that keeps the level adds neither. The whole context, with the representative
// fixture (8 issues, a PM inbox of 3 notices), stays within the 8192-byte hook output budget.
// TL3 gap: a real Claude Code host delivering the UserPromptSubmit additionalContext is not exercised here; mitigated
// by the plan's Step 8 E2E.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "pm-level-promote-ctx-"));
const savedCwd = process.cwd();
process.chdir(neutral);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(neutral, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
delete process.env.PM_INSTRUCTIONS_MD_PATH;
after(() => { process.chdir(savedCwd); fs.rmSync(neutral, { recursive: true, force: true }); restore(); });

const F = require(path.join(__dirname, "feature-3056-pm-level", "fixture.js"));
const { T, rec, seed, patchPm, world, promote, demote, ok } = F;
const B = require(path.join(__dirname, "feature-3056-pm-level", "budget-world.js"));

// The fixed sentence of the plan (Step 5); written here independently of the source.
const PML1_NOW = "PML2 duties no longer apply: you are PML1 now (level=pml1); follow only the PM session duties.";
const DELTA_HEAD = "[pm-instructions role=pm level=pml2 timing=session-start]";
const DELTA = B.sectionLines("PML2 delta", "Session start");
const ISSUES = [9301, 9302, 9303, 9304, 9305, 9306, 9307, 9308];
const inbox = () => [0, 1, 2].map((i) => ({ id: `nt-ctx-${i}`, kind: "lost", by_name: "PM-z", by_id: "pm-zzzzzzzzz", repos: [`o/q${i}`], all: null, at: T(i) }));
// pm(name, pml2) -> a seeded PM with the representative fixture: 8 issues and 3 waiting inbox notices.
function pm(name, pml2) {
  const p = seed(name, pml2, { issues: ISSUES.slice() });
  patchPm(p.sid, { pml2_notices: inbox() });
  return p;
}
const within = (r) => assert.ok(B.bytes(r.context) <= B.LIMIT, `${B.bytes(r.context)} bytes > ${B.LIMIT}`);

caseBegin("pm-level-promote-delta", "hooks/pm-session/promote.js");
test("T2 promote PML1 -> PML2: the context carries the PML2 delta block, no QCD-KPI block, within 8192 bytes", () => world(() => {
  const a = pm("PM-a");
  const r = promote(a.sid, "--repo x");
  ok(r);
  assert.ok(r.context.split("\n").includes(DELTA_HEAD), `no delta header: ${r.context.slice(0, 500)}`);
  for (const l of DELTA) assert.ok(r.context.includes(l), `delta line missing: ${l.slice(0, 120)}`);
  assert.ok(!/^\[qcd-kpi[ \]]/m.test(r.context), "a QCD-KPI block rode on the promote context");
  assert.ok(!r.context.includes(PML1_NOW), "PML1_NOW on a promote");
  within(r);
}));
test("T2 promote PML2 -> PML2 (another repo): no delta block and no PML1_NOW", () => world(() => {
  const a = pm("PM-a", rec({ "o/y": 1 }));
  const r = promote(a.sid, "--repo x");
  ok(r);
  assert.ok(!r.context.includes(DELTA_HEAD), "the delta block was repeated for a PM already PML2");
  assert.ok(!r.context.includes(PML1_NOW), "PML1_NOW on a promote");
}));
caseEnd();

// withMd(file, fn) -> fn() with PM_INSTRUCTIONS_MD_PATH pointing at file; the env is cleared again afterwards.
function withMd(file, fn) {
  process.env.PM_INSTRUCTIONS_MD_PATH = file;
  try { return fn(); } finally { delete process.env.PM_INSTRUCTIONS_MD_PATH; }
}
// promotedWithMd(file) — a PML1 -> PML2 promote under that md still succeeds, writes the record, and adds no delta block.
function promotedWithMd(file) {
  const a = pm("PM-a");
  const r = withMd(file, () => promote(a.sid, "--repo x"));
  ok(r);
  const kept = F.pml2Raw(a.sid);
  assert.ok(kept && (kept.repos || []).some((x) => x.repo === "o/x"), `no pml2 record for o/x: ${JSON.stringify(kept)}`);
  assert.ok(!r.context.split("\n").includes(DELTA_HEAD), "a delta header without a readable PML2 delta section");
}

caseBegin("pm-level-promote-fail-open", "hooks/pm-session/promote.js");
test("T2 promote fails open when PM_INSTRUCTIONS_MD_PATH names no file", () => world(() => {
  promotedWithMd(path.join(neutral, "no-such-pm-instructions.md"));
}));
test("T2 promote fails open when the md has no ## PML2 delta section", () => world(() => {
  const lines = fs.readFileSync(B.W8.SSOT_MD, "utf8").split(/\r?\n/);
  const a = lines.indexOf("## PML2 delta");
  let b = a + 1;
  while (a >= 0 && b < lines.length && !/^## /.test(lines[b])) b++;
  const kept = a < 0 ? lines : lines.slice(0, a).concat(lines.slice(b));
  const file = path.join(neutral, "pm-instructions-no-delta.md");
  fs.writeFileSync(file, kept.join("\n"));
  assert.ok(!fs.readFileSync(file, "utf8").includes("## PML2 delta"), "the fixture md still has the delta heading");
  promotedWithMd(file);
}));
caseEnd();

caseBegin("pm-level-demote-pml1-now","hooks/pm-session/writer.js");
test("T2 demote PML2 -> PML1: the context carries PML1_NOW and no delta block, within 8192 bytes", () => world(() => {
  const a = pm("PM-a", rec({ "o/x": 1 }));
  const r = demote(a.sid, "--repo x");
  ok(r);
  assert.ok(r.context.includes(PML1_NOW), `no PML1_NOW: ${r.context.slice(0, 500)}`);
  assert.ok(!r.context.includes(DELTA_HEAD), "a delta block on a demote");
  within(r);
}));
test("T2 demote that leaves another PML2 repo: no PML1_NOW", () => world(() => {
  const a = pm("PM-a", rec({ "o/x": 1, "o/y": 2 }));
  const r = demote(a.sid, "--repo x");
  ok(r);
  assert.ok(!r.context.includes(PML1_NOW), "PML1_NOW while the PM is still PML2");
}));
caseEnd();
