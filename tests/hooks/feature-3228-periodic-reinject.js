"use strict";
// Tests: hooks/lib/periodic-reinject.js, hooks/conv-lang-reinject.js, hooks/post-compact.js
// Tags: TL2, scope:issue-specific, qcd-kpi, issue-3228, issue-3280, reinject, pm-session, post-tool-use, post-compact, sidecar, conv-lang
// #3228 S7/S8 (detail plan), as changed by #3056 branch B and #3280: the reinject hook carries two payloads,
// conv-lang and PM (duties + QCD-KPI block). The conv-lang directive comes back every 10 main-session tool
// calls (#3280 count design, no longer 128 KB of growth); the PM payload is once-only: PostCompact resets the
// count and arms it, so the next PostToolUse carries it exactly once; a session with no active payload never
// touches the sidecar.
// TL3 gap: a real Claude Code host firing PostToolUse / PostCompact in one session.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../bin/feature-3228-qcd-kpi/fixture");
const W8 = require("./feature-3019-pm-instructions/world");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "periodic-reinject-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts-top");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
const KB128 = 128 * 1024;
const SIDECAR = "conv-lang-reinject.json";
const CONV_HEAD = "Respond to the user in japanese.";

const S = W8.makeShared(TMP);
const w = W8.makeWorld(S, "reinject");
const STATE = path.join(TMP, "agents-state");
F.writeLines(F.ledgerPathIn(path.join(STATE, "logs")), [F.ledgerRow({ kpi_id: "D-TTR", unit: "h", value: 200, baseline: 24,
  measured_at: new Date().toISOString(), hard: { breached: true, terms: ["abs"], reference: false } })]);
const ENV = (lang) => ({ AGENTS_STATE_DIR: STATE, CONV_LANG: lang });
const tpath = (sid) => path.join(S.transcripts, `${sid}.jsonl`);
const grow = (sid, n) => fs.appendFileSync(tpath(sid), "x".repeat(n));
const sidecar = (sid) => path.join(w.state, `${sid}.control`, SIDECAR);
const car = (sid) => (fs.existsSync(sidecar(sid)) ? JSON.parse(fs.readFileSync(sidecar(sid), "utf8")) : undefined);
const seedCar = (sid, obj) => { fs.mkdirSync(path.dirname(sidecar(sid)), { recursive: true }); fs.writeFileSync(sidecar(sid), JSON.stringify(obj)); };
let tu = 0;
// post(sid, lang) -> one main-session tool call with its own tool_use_id (the ledger counts calls by id).
const post = (sid, lang) => w.hook("conv-lang-reinject.js", sid, "PostToolUse", ENV(lang), { tool_name: "Bash", tool_use_id: `toolu_3228_${++tu}` });
let seq = 0;
function pmSession() {
  const sid = W8.P.uuid(0x32281000 + ++seq);
  w.pm(sid, W8.P.pm({ id: `pm-reinj${String(seq).padStart(5, "0")}`, name: `PM-r${seq}`, issues: [5200 + seq] }));
  grow(sid, 5000);
  return sid;
}

caseBegin("pm-payload-not-periodic", "hooks/lib/periodic-reinject.js");
test("3228 S8 (#3056 inverted, #3280): a PM session with a noop CONV_LANG gets nothing across 12 tool calls", () => {
  const sid = pmSession();
  for (let i = 1; i <= 12; i++) {
    const r = post(sid, "english");
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(r.ctx, "", `call ${i} must not carry the PM payload: ${r.ctx.slice(0, 300)}`);
    // #3056 p3: the once "pm" payload is active only while pending, so with a noop CONV_LANG nothing is active.
    assert.strictEqual(fs.existsSync(sidecar(sid)), false, `call ${i}: a session with no active payload must not touch the sidecar`);
  }
});
test("3228 S8 (#3280): a PM session with CONV_LANG=japanese gets only the CONV_LANG directive on the due call", () => {
  const sid = pmSession();
  seedCar(sid, { count: 9, epoch: 0, calls: [] });
  const r = post(sid, "japanese");
  assert.ok(r.ctx.includes(CONV_HEAD), r.ctx.slice(0, 300));
  assert.ok(!r.ctx.includes("[pm-instructions role=pm ") && !r.ctx.includes("[qcd-kpi"), r.ctx.slice(0, 300));
  assert.strictEqual((car(sid) || {}).count, 0, "the due call resets the count");
});
test("3280: below 10 tool calls nothing comes back, the 10th call carries the directive once", () => {
  const sid = pmSession();
  for (let i = 1; i <= 9; i++) assert.strictEqual(post(sid, "japanese").ctx, "", `call ${i} carries nothing`);
  const r = post(sid, "japanese"); // no transcript growth: only the call count can make this call due
  assert.strictEqual(r.ctx.split(CONV_HEAD).length - 1, 1, `the 10th call carries the directive once: ${r.ctx.slice(0, 300)}`);
});
caseEnd();

caseBegin("post-compact-resets-count", "hooks/post-compact.js");
test("3280: PostCompact resets the count, advances the epoch and arms the PM payload", () => {
  const sid = pmSession();
  seedCar(sid, { count: 7, epoch: 2, calls: [{ id: "old", due: false }] });
  const r = w.hook("post-compact.js", sid, "PostCompact", ENV("japanese"));
  assert.strictEqual(r.code, 0, r.err);
  const c = car(sid) || {};
  assert.deepStrictEqual([c.count, c.epoch, (c.calls || []).length, c.baselineBytes], [0, 3, 0, undefined], JSON.stringify(c));
  assert.deepStrictEqual(c.pendingOnce, ["pm"], JSON.stringify(c));
});
test("3228 S8 (#3056 branch B): the PostToolUse right after PostCompact carries the PM payload once", () => {
  const sid = pmSession();
  post(sid, "japanese");
  w.hook("post-compact.js", sid, "PostCompact", ENV("japanese"));
  const r = post(sid, "japanese");
  assert.strictEqual(r.ctx.split("[pm-instructions role=pm ").length - 1, 1, r.ctx.slice(0, 300));
  assert.ok(r.ctx.includes("[qcd-kpi") && /^D-TTR HARD /m.test(r.ctx), r.ctx.slice(-400));
  assert.strictEqual(post(sid, "japanese").ctx, "", "the PM payload must not come twice");
});
caseEnd();

caseBegin("inactive-session-untouched", "hooks/conv-lang-reinject.js");
test("3228 S7: a non-PM session with a noop CONV_LANG writes no sidecar and emits nothing", () => {
  const sid = W8.P.uuid(0x32282001);
  w.plain(sid);
  grow(sid, KB128 * 2);
  const r = post(sid, "english");
  assert.deepStrictEqual([r.code, r.ctx, fs.existsSync(sidecar(sid))], [0, "", false]);
});
caseEnd();

caseBegin("reset-count-export", "hooks/lib/periodic-reinject.js");
test("3280: periodic-reinject.js exports resetCount(sid) and armOnce(sid, names); resetBaseline is gone", () => {
  const lib = require(path.join(W8.ROOT, "hooks", "lib", "periodic-reinject.js"));
  assert.strictEqual(typeof lib.resetCount, "function", "resetCount");
  assert.strictEqual(typeof lib.armOnce, "function", "armOnce");
  assert.strictEqual(lib.resetBaseline, undefined, "the byte-baseline name is retired (CPR-NRS)");
  assert.strictEqual(lib.REINJECT_BYTES, undefined, "the byte threshold is retired");
});
caseEnd();
