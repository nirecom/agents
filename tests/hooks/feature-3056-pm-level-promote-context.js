"use strict";
// tests/hooks/feature-3056-pm-level-promote-context.js
// Tests: hooks/pm-session/promote.js, hooks/pm-session/writer.js, hooks/pm-session/writer-output.js
// Tags: TL2, scope:issue-specific, pm-session, pm-level, hook-output-budget, issue-3056, pm-duties-delivery, continuation-sidecar, fail-open
// #3056 T2 (promote / demote paths): PM duties reach the model per trigger. A promote that takes a PML1 PM to PML2 adds
// the common face (PM body, PML2 delta, QCD-KPI; p3) to its context and queue; a demote that takes a PML2 PM to PML1 adds the fixed PML1_NOW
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

// #3056 p3: the promote carries the common face (PM body + delta + QCD-KPI); what does not fit waits in the
// continuation sidecar, drained here with continuation.consume (the reinject run's source).
const PM_BODY = B.sectionLines("PM session", "Session start");
const CT = () => {
  try { return require(path.join(F.P.ROOT, "hooks", "lib", "pm-instructions", "continuation.js")); } catch (e) { throw new Error(`continuation.js could not be loaded (not implemented yet?): ${e.message}`); }
};
const drain = (sid) => { const out = []; for (let i = 0; i < 50; i++) { const c = CT().consume(sid); if (c === null || c === undefined) break; out.push(c); } return out; };
// inOrder(text, lines, label) -> every line is in text, each after the previous one.
function inOrder(text, lines, label) {
  let at = -1;
  for (const l of lines) { const i = text.indexOf(l, at + 1); assert.ok(i > at, `${label} line missing or out of order: ${l.slice(0, 120)}`); at = i; }
}
// withQcd(fn) -> fn() with AGENTS_STATE_DIR on an empty dir (no ledger: the QCD-KPI block is its no-ledger line).
function withQcd(fn) {
  const saved = process.env.AGENTS_STATE_DIR;
  process.env.AGENTS_STATE_DIR = fs.mkdtempSync(path.join(neutral, "agents-state-"));
  try { return fn(); } finally { if (saved === undefined) delete process.env.AGENTS_STATE_DIR; else process.env.AGENTS_STATE_DIR = saved; }
}

caseBegin("pm-level-promote-delta", "hooks/pm-session/promote.js");
test("T2 promote PML1 -> PML2: context + queued rest carry every line of the common face (PM body, delta, QCD-KPI), each output within 8192 bytes", () => world(() => withQcd(() => {
  const a = pm("PM-a");
  const r = promote(a.sid, "--repo x");
  ok(r);
  const rest = drain(a.sid);
  const all = [r.context].concat(rest).join("\n");
  assert.ok(all.split("\n").includes(DELTA_HEAD), `no delta header: ${r.context.slice(0, 500)}`);
  inOrder(all, PM_BODY, "PM body");
  inOrder(all, DELTA, "delta");
  // #3228 header forms: `[qcd-kpi]` (pml1) or `[qcd-kpi qcd_max_fixer_sessions=…]` (pml2, the census header).
  assert.ok(/^\[qcd-kpi[ \]]/m.test(all), "the common face carries the QCD-KPI block");
  assert.ok(!all.includes(PML1_NOW), "PML1_NOW on a promote");
  within(r);
  for (const c of rest) assert.ok(B.bytes(c) <= B.LIMIT, `a queued chunk of ${B.bytes(c)} bytes > ${B.LIMIT}`);
})));
test("T2 promote that drops another PM from PML2 queues PML1_NOW for that loser's next hook event", () => world(() => {
  const b = pm("PM-b", rec({ "o/x": 1 }));
  const a = pm("PM-a");
  ok(promote(a.sid, "--repo x"));
  assert.strictEqual(F.levelOf(b.id), "pml1", "the fixture drops PM-b to PML1");
  const got = drain(b.sid).join("\n");
  assert.ok(got.includes(PML1_NOW), `the loser's queue carries PML1_NOW: ${got.slice(0, 300)}`);
  assert.ok(!drain(a.sid).join("\n").includes(PML1_NOW), "the winner gets no PML1_NOW");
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
  assertFallbackNote(r, "promote");
}
// assertFallbackNote(r, label) — the duties could not be built, so the context names the CLI (FULL_DUTIES) in a
// [pm-session] note instead of going silent (p3 delivery.fallbackNote, route-table row 15).
function assertFallbackNote(r, label) {
  const note = String(r.context || "").split("\n").find((l) => l.startsWith("[pm-session]") && l.includes("bin/pm-instructions"));
  assert.ok(note, `${label}: no [pm-session] fallback note naming bin/pm-instructions: ${String(r.context || "").slice(0, 400)}`);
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

caseBegin("pm-level-inherit-fail-open", "hooks/pm-session/writer.js");
test("inherit (/resume-session --from) under an unreadable md still inherits and adds the FULL_DUTIES fallback note", () => world(() => {
  const old = pm("PM-c");
  const nu = F.W.nextSid();
  F.P.seedState(nu);
  const r = withMd(path.join(neutral, "no-such-pm-instructions.md"), () => F.run(nu, "resume-session", `--from ${old.sid}`));
  ok(r);
  assert.strictEqual((F.P.readPm(nu) || {}).id, old.id, "the inherit itself succeeds");
  assertFallbackNote(r, "inherit");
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

// writer-output.withDuties driven directly: delivery.prepare / the budget assembly are swapped on their cached module
// objects (withDuties reads them at call time), so the face, a throw, and the queue outcome are fixed per case.
const WO = () => require(path.join(F.P.ROOT, "hooks", "pm-session", "writer-output.js"));
const DLV = () => require(path.join(F.P.ROOT, "hooks", "lib", "pm-instructions", "delivery.js"));
const HOB = () => require(path.join(F.P.ROOT, "hooks", "lib", "hook-output-budget.js"));
const contFile = (sid) => path.join(require(path.join(F.P.ROOT, "hooks", "workflow-state", "state-io", "control-dir")).getSessionControlDir(sid), "pm-duties-continuation.json");
const FACE_TEXT = `[pm-instructions role=pm level=pml1 timing=session-start]\n${"face minimal line ".repeat(10)}`;
// face(o) -> a PM face whose minimal form is FACE_TEXT; o.throws makes its assembly raise.
const face = (o) => ({
  minimalBytes: B.bytes(FACE_TEXT),
  renderWithin: () => { if (o && o.throws) throw new Error("face renderWithin boom"); return FACE_TEXT; },
  renderParts: () => { if (o && o.throws) throw new Error("face renderParts boom"); return { text: FACE_TEXT, rest: [] }; },
});
// swapped(pairs, fn) -> fn() with each [module, key, value] swapped in, restored after.
function swapped(pairs, fn) {
  const old = pairs.map(([m, k]) => m[k]);
  for (const [m, k, v] of pairs) m[k] = v;
  try { return fn(); } finally { pairs.forEach(([m, k], i) => { m[k] = old[i]; }); }
}
let woSeq = 0;
const woSid = () => `3056a0de-0000-4000-8000-${String(++woSeq).padStart(12, "0")}`;
// bigContext() -> a command result plus an inbox of 120 notice lines, past the 8192-byte budget; each line unique.
const bigContext = () => ["[pm-session] PM-wo recorded (route init)."].concat(Array.from({ length: 120 }, (_, i) => `[pm-inbox] notice ${i}: ${"n".repeat(80)}`)).join("\n");

caseBegin("pm-writer-output-duties-fail-open", "hooks/pm-session/writer-output.js");
for (const [label, pairs] of [
  ["delivery.prepare throws", () => [[DLV(), "prepare", () => { throw new Error("prepare boom"); }]]],
  ["the face assembly throws", () => [[DLV(), "prepare", () => ({ kind: "pm", face: face({ throws: true }) })]]],
  ["the budget assembly throws", () => [[DLV(), "prepare", () => ({ kind: "pm", face: face() })], [HOB(), "assembleWithinBudget", () => { throw new Error("budget boom"); }]]],
]) {
  test(`withDuties: ${label} -> the original context plus the [pm-session] note naming FULL_DUTIES`, () => {
    const ctx = "[pm-session] PM-wo recorded (route init).\n[pm-inbox] notice 0";
    const r = swapped(pairs(), () => WO().withDuties(woSid(), { context: ctx, delivery: { route: "init" } }, { cwd: neutral }));
    assert.ok(r.context.startsWith(`${ctx}\n`), `the original context is not kept: ${r.context.slice(0, 300)}`);
    const note = r.context.slice(ctx.length + 1);
    assert.ok(note.startsWith("[pm-session]") && note.includes(HOB().FULL_DUTIES), `no fallback note naming FULL_DUTIES: ${note}`);
    assert.ok(!("delivery" in r), "delivery leaked out of the writer");
  });
}
caseEnd();

caseBegin("pm-writer-output-duties-over-budget", "hooks/pm-session/writer-output.js");
test("withDuties: a context past 8192 bytes is cut to <= 8192 and every cut line waits in the continuation queue", () => {
  const sid = woSid();
  const ctx = bigContext();
  assert.ok(B.bytes(ctx) > B.LIMIT, `fixture: ${B.bytes(ctx)} bytes`);
  const r = swapped([[DLV(), "prepare", () => ({ kind: "pm", face: face() })]], () => WO().withDuties(sid, { context: ctx, delivery: { route: "init" } }, { cwd: neutral }));
  assert.ok(B.bytes(r.context) <= B.LIMIT, `${B.bytes(r.context)} bytes > ${B.LIMIT}`);
  assert.ok(r.context.includes(FACE_TEXT), "the minimal face is missing");
  const out = new Set(r.context.split("\n"));
  const queued = new Set(drain(sid).join("\n").split("\n"));
  const lines = ctx.split("\n");
  assert.ok(lines.some((l) => !out.has(l)), "fixture: no line was cut, the queue path is not exercised");
  for (const l of lines) assert.ok(out.has(l) || queued.has(l), `a line was lost: ${l.slice(0, 60)}`);
});
// A face shaped like the real one: part0(notice) ends with the parts notice, or with the FULL_DUTIES pointer on null.
const pointerFace = () => Object.assign(face(), { part0: (n) => `${FACE_TEXT}\n${n || `${HOB().FULL_DUTIES}.`}` });
const overflowFile = (sid) => path.join(path.dirname(contFile(sid)), "pm-inbox-overflow.md");
// refused(sid, ctx) -> withDuties over ctx while a fixture holds the continuation queue's lock (the queue refuses).
function refused(sid, ctx) {
  const lock = `${contFile(sid)}.lock`;
  fs.mkdirSync(lock, { recursive: true });
  fs.writeFileSync(path.join(lock, "owner"), "fixture-holder");
  try {
    return swapped([[DLV(), "prepare", () => ({ kind: "pm", face: pointerFace() })]], () => WO().withDuties(sid, { context: ctx, delivery: { route: "init" } }, { cwd: neutral }));
  } finally { fs.rmSync(lock, { recursive: true, force: true }); }
}
const fileLines = (f) => new Set(fs.readFileSync(f, "utf8").split(/\r?\n/));
test("withDuties: a queue that refuses (lock held) cuts the output to <= 8192 and moves the cut lines to pm-inbox-overflow.md", () => {
  const sid = woSid();
  const ctx = bigContext();
  const r = refused(sid, ctx);
  assert.ok(B.bytes(r.context) <= B.LIMIT, `${B.bytes(r.context)} bytes > ${B.LIMIT}`);
  assert.ok(r.context.includes(HOB().FULL_DUTIES), "the output lacks the full-duties pointer");
  assert.ok(!r.context.includes("follows in the next hook outputs"), "the output promises a continuation the queue refused");
  const notes = r.context.split("\n").filter((l) => l.startsWith("[pm-session]") && l.includes("pm-inbox-overflow.md"));
  assert.strictEqual(notes.length, 1, `expected one [pm-session] overflow line: ${JSON.stringify(notes)}`);
  const slash = (s) => s.replace(/\\/g, "/");
  assert.ok(slash(notes[0]).includes(slash(overflowFile(sid))), `the overflow line does not name the absolute ${overflowFile(sid)}: ${notes[0]}`);
  assert.ok(fs.existsSync(overflowFile(sid)), "no overflow file was written");
  const out = new Set(r.context.split("\n"));
  const kept = fileLines(overflowFile(sid));
  const lines = ctx.split("\n");
  assert.ok(lines.some((l) => !out.has(l)), "fixture: no line was cut, the overflow path is not exercised");
  for (const l of lines) assert.ok(out.has(l) || kept.has(l), `a line was lost: ${l.slice(0, 60)}`);
  assert.ok(!fs.existsSync(contFile(sid)), "a continuation was written without the lock");
});
test("withDuties: a queue that refuses and an overflow file that cannot be written leave every line in the output", () => {
  const sid = woSid();
  const ctx = bigContext();
  fs.mkdirSync(overflowFile(sid), { recursive: true });
  const r = refused(sid, ctx);
  const out = new Set(r.context.split("\n"));
  for (const l of ctx.split("\n")) assert.ok(out.has(l), `a line was dropped with both sinks refusing: ${l.slice(0, 60)}`);
  assert.ok(!r.context.includes("follows in the next hook outputs"), "the output promises a continuation the queue refused");
});
test("withDuties: an overflow file with unread content is appended to, not overwritten", () => {
  const sid = woSid();
  const prior = "[pm-inbox] unread notice from an earlier output";
  fs.mkdirSync(path.dirname(overflowFile(sid)), { recursive: true });
  fs.writeFileSync(overflowFile(sid), `${prior}\n`);
  const ctx = bigContext();
  const r = refused(sid, ctx);
  const kept = fileLines(overflowFile(sid));
  assert.ok(kept.has(prior), "the unread content was overwritten");
  const out = new Set(r.context.split("\n"));
  for (const l of ctx.split("\n")) assert.ok(out.has(l) || kept.has(l), `a line was lost: ${l.slice(0, 60)}`);
  assert.ok(ctx.split("\n").some((l) => !out.has(l) && kept.has(l)), "no cut line reached the overflow file");
});
caseEnd();
