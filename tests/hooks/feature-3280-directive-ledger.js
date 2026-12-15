"use strict";
// Tests: hooks/lib/directive-ledger.js, hooks/lib/periodic-reinject.js, hooks/lib/control-sidecar.js
// Tags: TL1, TL2, scope:issue-specific, issue-3280, conv-lang, reinject, sidecar, lock, concurrency, hooks
// #3280 change 1: the directive delivery ledger. The periodic re-injection counts tool calls (10) instead of
// transcript bytes; one record per tool_use_id says whether the call is due and whether a wrapper prefixed
// it; epoch stops a stale periodic decision from emitting twice; a lock failure changes nothing.
// TL3 gap (what this test does NOT catch):
// - a real Claude Code host firing parallel PostToolUse hooks for one assistant turn
// Closest-to-action mitigation: parallel-claim-count and parallel-once-single-emit run real child processes.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const X = require("./feature-3280-directive-ledger/fixture");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3280-ledger-"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts-empty");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
process.env.CONV_LANG = "english";
const TX = path.join(TMP, "transcript.jsonl");
fs.writeFileSync(TX, "");
const prevCwd = process.cwd();
process.chdir(TMP);
after(() => { process.chdir(prevCwd); restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const L = () => X.lib("directive-ledger.js");
const R = () => X.lib("periodic-reinject.js");
const at = (sid, id, extra) => X.input(sid, id, TX, extra);
// nine(sid, conv) runs nine non-due calls n1..n9 and returns their results.
const nine = (sid, conv) => X.runSeq(R().run, sid, TX, X.ids("n", 1, 9), [conv]);

caseBegin("ledger-exports", "hooks/lib/directive-ledger.js");
test("directive-ledger and periodic-reinject export the count-based interface", () => {
  const l = L();
  assert.deepStrictEqual([l.INTERVAL_CALLS, l.CALLS_KEPT, l.SIDECAR], [10, 32, X.SIDECAR]);
  for (const f of ["decide", "settleReinject", "claimPrefix", "resetCount", "armOnce"]) assert.strictEqual(typeof l[f], "function", f);
  const r = R();
  assert.deepStrictEqual([r.INTERVAL_CALLS, r.SIDECAR], [10, X.SIDECAR]);
  for (const f of ["resetCount", "armOnce", "run"]) assert.strictEqual(typeof r[f], "function", f);
  assert.strictEqual(r.resetBaseline, undefined, "resetBaseline is renamed to resetCount");
  assert.strictEqual(r.REINJECT_BYTES, undefined, "the byte threshold is gone");
});
caseEnd();

caseBegin("count-due-cycle", "hooks/lib/periodic-reinject.js");
test("9 calls are not due, the 10th emits the directive and resets the count; the 20th emits again", () => {
  const sid = X.newSid("cycle");
  const { CONV } = X.stubs();
  assert.deepStrictEqual(nine(sid, CONV), Array(9).fill(null));
  assert.strictEqual(X.readCar(sid).count, 9);
  assert.strictEqual(R().run(at(sid, "n10"), [CONV]), "CONV-TEXT");
  assert.deepStrictEqual([X.readCar(sid).count, X.readCar(sid).epoch], [0, 1]);
  assert.deepStrictEqual(X.runSeq(R().run, sid, TX, X.ids("n", 11, 19), [CONV]), Array(9).fill(null));
  assert.strictEqual(R().run(at(sid, "n20"), [CONV]), "CONV-TEXT");
  assert.deepStrictEqual([X.readCar(sid).count, X.readCar(sid).epoch], [0, 2]);
});
test("a repeated tool_use_id is decided once: it neither counts again nor emits twice", () => {
  const sid = X.newSid("idem");
  const { CONV } = X.stubs();
  R().run(at(sid, "a"), [CONV]);
  R().run(at(sid, "a"), [CONV]);
  assert.strictEqual(X.readCar(sid).count, 1);
  X.runSeq(R().run, sid, TX, X.ids("n", 2, 9), [CONV]);
  assert.strictEqual(R().run(at(sid, "n10"), [CONV]), "CONV-TEXT");
  assert.strictEqual(R().run(at(sid, "n10"), [CONV]), null, "the due call emits once");
  assert.strictEqual(X.readCar(sid).count, 0);
});
test("an inactive session with nothing pending writes no sidecar and emits nothing", () => {
  const sid = X.newSid("inactive");
  const { CONV } = X.stubs({ convActive: false });
  assert.strictEqual(R().run(at(sid, "a"), [CONV]), null);
  assert.strictEqual(fs.existsSync(X.carPath(sid)), false);
});
caseEnd();

caseBegin("arrival-order-wrapper-and-reinject", "hooks/lib/directive-ledger.js");
test("wrapper first on the due call: no prefix, and the re-injection still emits", () => {
  const sid = X.newSid("wfirst");
  const { CONV } = X.stubs();
  nine(sid, CONV);
  assert.strictEqual(L().claimPrefix(at(sid, "n10")), false);
  assert.strictEqual(R().run(at(sid, "n10"), [CONV]), "CONV-TEXT");
});
test("re-injection first on the due call: it emits, and the wrapper then does not prefix", () => {
  const sid = X.newSid("rfirst");
  const { CONV } = X.stubs();
  nine(sid, CONV);
  assert.strictEqual(R().run(at(sid, "n10"), [CONV]), "CONV-TEXT");
  assert.strictEqual(L().claimPrefix(at(sid, "n10")), false);
});
test("two wrappers on a non-due call: only the first prefixes; the re-injection emits nothing", () => {
  const sid = X.newSid("twowrap");
  const { CONV } = X.stubs();
  assert.strictEqual(L().claimPrefix(at(sid, "x")), true);
  assert.strictEqual(L().claimPrefix(at(sid, "x")), false);
  assert.strictEqual(R().run(at(sid, "x"), [CONV]), null);
  const rec = X.readCar(sid).calls.find((c) => c.id === "x");
  assert.deepStrictEqual([X.readCar(sid).count, rec.prefixed, rec.due], [1, true, false]);
});
caseEnd();

caseBegin("epoch-stale-periodic", "hooks/lib/directive-ledger.js");
test("A (count 10) and B (count 11) both periodic: A emits and resets; B emits nothing and the B wrapper prefixes", () => {
  const sid = X.newSid("epoch");
  const { CONV } = X.stubs();
  nine(sid, CONV);
  assert.strictEqual(L().claimPrefix(at(sid, "A")), false, "A is due at count 10");
  assert.strictEqual(L().claimPrefix(at(sid, "B")), false, "B is due at count 11");
  assert.strictEqual(R().run(at(sid, "A"), [CONV]), "CONV-TEXT");
  assert.deepStrictEqual([X.readCar(sid).count, X.readCar(sid).epoch], [0, 1]);
  assert.strictEqual(R().run(at(sid, "B"), [CONV]), null, "B's periodic decision is from the old epoch");
  assert.deepStrictEqual([X.readCar(sid).count, X.readCar(sid).epoch], [0, 1], "B's settle leaves the count alone");
  assert.strictEqual(L().claimPrefix(at(sid, "B")), true, "B was settled first, so its wrapper prefixes");
  assert.strictEqual(L().claimPrefix(at(sid, "B")), false);
});
caseEnd();

caseBegin("lock-timeout", "hooks/lib/directive-ledger.js");
test("a held lock: settle emits nothing and changes nothing; claimPrefix returns null; the next call recovers", () => {
  const sid = X.newSid("lock");
  const { CONV } = X.stubs();
  nine(sid, CONV);
  const before = fs.readFileSync(X.carPath(sid), "utf8");
  const release = X.holdLock(sid);
  let t0 = Date.now();
  try {
    assert.strictEqual(R().run(at(sid, "n10"), [CONV]), null);
    const waited = Date.now() - t0;
    assert.ok(waited >= 800 && waited < 1900, `bounded wait near LOCK_WAIT_MS 1000 (${waited} ms)`);
    t0 = Date.now();
    assert.strictEqual(L().claimPrefix(at(sid, "w1")), null);
    assert.ok(Date.now() - t0 < 1200, `the wrapper waits about 500 ms (${Date.now() - t0} ms)`);
  } finally { release(); }
  assert.strictEqual(fs.readFileSync(X.carPath(sid), "utf8"), before, "count, epoch and calls unchanged");
  t0 = Date.now();
  assert.strictEqual(R().run(at(sid, "n11"), [CONV]), "CONV-TEXT", "the next call is due and emits");
  assert.ok(Date.now() - t0 < 900, "no lock wait once the lock is gone");
});
caseEnd();

caseBegin("parallel-claim-count", "hooks/lib/directive-ledger.js");
test("8 processes deciding different tool_use_ids at once lose no increment", async () => {
  const sid = X.newSid("par");
  const res = await X.parallel("claim", sid, X.ids("p", 1, 8), TX, TMP);
  for (const r of res) assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(X.readCar(sid).count, 8);
  assert.strictEqual(new Set(X.readCar(sid).calls.map((c) => c.id)).size, 8);
});
caseEnd();

caseBegin("parallel-once-single-emit", "hooks/lib/periodic-reinject.js");
test("two processes racing to emit the pending PM payload: it comes out exactly once", async () => {
  const sid = X.newSid("paronce");
  X.seedCar(sid, { count: 0, epoch: 0, calls: [], pendingOnce: ["pm"] });
  const res = await X.parallel("run", sid, ["q1", "q2", "q3", "q4"], TX, TMP);
  for (const r of res) assert.strictEqual(r.code, 0, r.err);
  const total = res.reduce((n, r) => n + (r.out.split("PM-TEXT").length - 1), 0);
  assert.strictEqual(total, 1, res.map((r) => r.out).join(" | "));
  assert.ok(!(X.readCar(sid).pendingOnce || []).includes("pm"));
});
caseEnd();

caseBegin("reset-count-and-arm-once", "hooks/lib/directive-ledger.js");
test("resetCount / armOnce zero the count, advance epoch, clear calls and keep pendingOnce and judged", () => {
  const sid = X.newSid("reset");
  X.seedCar(sid, { count: 7, epoch: 3, calls: [{ id: "z", due: false }], pendingOnce: ["pm"], judged: "k1" });
  R().resetCount(sid);
  let c = X.readCar(sid);
  assert.deepStrictEqual([c.count, c.epoch, (c.calls || []).length, c.pendingOnce, c.judged], [0, 4, 0, ["pm"], "k1"]);
  R().armOnce(sid, ["pm", "other"]);
  c = X.readCar(sid);
  assert.deepStrictEqual([c.count, c.epoch, c.pendingOnce], [0, 5, ["pm", "other"]], "armOnce adds no duplicate name");
});
test("UserPromptSubmit resets the same way and emits no periodic directive", () => {
  const sid = X.newSid("ups");
  const { CONV } = X.stubs();
  X.seedCar(sid, { count: 9, epoch: 2, calls: [], pendingOnce: ["pm"] });
  const out = R().run(at(sid, undefined, { hook_event_name: "UserPromptSubmit" }), [CONV]);
  assert.ok(!String(out).includes("CONV-TEXT"), String(out));
  const c = X.readCar(sid);
  assert.deepStrictEqual([c.count, c.epoch, c.pendingOnce], [0, 3, ["pm"]]);
  assert.strictEqual(R().run(at(sid, "after"), [CONV]), null, "the next call is call 1, not call 10");
});
caseEnd();

const OS = require("./feature-3280-directive-ledger/once-and-shapes");
const ctx = { X, R, L, at, TX };

caseBegin("pending-once-consumption", "hooks/lib/periodic-reinject.js");
OS.pendingOnce(ctx);
caseEnd();

caseBegin("legacy-and-corrupt-sidecar", "hooks/lib/directive-ledger.js");
OS.sidecarShapes(ctx);
caseEnd();

caseBegin("calls-bounded-and-subagent-ignored", "hooks/lib/directive-ledger.js");
OS.boundsAndSubagent(ctx);
caseEnd();

caseBegin("missing-input-fields-fail-open", "hooks/lib/periodic-reinject.js");
OS.missingFields(ctx);
caseEnd();

caseBegin("update-sidecar-contract", "hooks/lib/control-sidecar.js");
OS.updateSidecarContract(ctx);
caseEnd();
