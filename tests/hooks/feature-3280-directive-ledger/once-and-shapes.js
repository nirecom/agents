"use strict";
// Case bodies of tests/hooks/feature-3280-directive-ledger.js (the markers stay in the entry file):
// the once-payload consumption order, sidecar shapes, bounds, fail-open inputs and updateSidecar.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");

const pendingOf = (car) => (car && Array.isArray(car.pendingOnce) ? car.pendingOnce : []);
const seedPm = (X, sid) => X.seedCar(sid, { count: 0, epoch: 0, calls: [], pendingOnce: ["pm"] });

function pendingOnce({ X, R, at, TX }) {
  test("active throws, render throws or returns empty: nothing is emitted, pm stays pending and comes out on the next call", () => {
    for (const bad of [{ onceActiveThrows: true }, { onceThrows: true }, { onceText: "" }]) {
      const sid = X.newSid("hold");
      seedPm(X, sid);
      const S = X.stubs(bad);
      const out = R().run(at(sid, "a"), [S.CONV, S.ONCE]);
      assert.ok(!String(out).includes("PM-TEXT"), String(out));
      assert.deepStrictEqual(pendingOf(X.readCar(sid)), ["pm"], JSON.stringify(bad));
      const G = X.stubs();
      assert.ok(String(R().run(at(sid, "b"), [G.CONV, G.ONCE])).includes("PM-TEXT"));
      assert.deepStrictEqual(pendingOf(X.readCar(sid)), []);
    }
  });
  test("active false: pm is consumed without output and is not evaluated again", () => {
    const sid = X.newSid("inactive-once");
    seedPm(X, sid);
    const S = X.stubs({ onceActive: false });
    assert.ok(!String(R().run(at(sid, "a"), [S.CONV, S.ONCE])).includes("PM-TEXT"));
    assert.deepStrictEqual(pendingOf(X.readCar(sid)), []);
    R().run(at(sid, "b"), [S.CONV, S.ONCE]);
    assert.deepStrictEqual([S.calls.onceActive, S.calls.onceRender], [1, 0]);
  });
  test("a failed (lock-held) update emits nothing and keeps pm; the next call emits it", () => {
    const sid = X.newSid("lock-once");
    seedPm(X, sid);
    const S = X.stubs();
    const release = X.holdLock(sid);
    try { assert.strictEqual(R().run(at(sid, "a"), [S.CONV, S.ONCE]), null); } finally { release(); }
    assert.deepStrictEqual(pendingOf(X.readCar(sid)), ["pm"]);
    assert.ok(String(R().run(at(sid, "b"), [S.CONV, S.ONCE])).includes("PM-TEXT"));
  });
  test("without pm in pendingOnce, pm's active and render are never called, even on the due call", () => {
    const sid = X.newSid("nopm");
    const S = X.stubs();
    const outs = X.runSeq(R().run, sid, TX, X.ids("n", 1, 10), [S.CONV, S.ONCE]);
    assert.strictEqual(outs[9], "CONV-TEXT");
    assert.deepStrictEqual([S.calls.onceActive, S.calls.onceRender], [0, 0]);
  });
  test("a due call with pm pending carries both texts once", () => {
    const sid = X.newSid("both");
    X.seedCar(sid, { count: 9, epoch: 0, calls: [], pendingOnce: ["pm"] });
    const S = X.stubs();
    const out = String(R().run(at(sid, "n10"), [S.CONV, S.ONCE]));
    assert.deepStrictEqual([out.split("CONV-TEXT").length - 1, out.split("PM-TEXT").length - 1], [1, 1], out);
  });
}

function sidecarShapes({ X, R, L, at, TX }) {
  test("legacy {baselineBytes, pendingOnce}: counts from 0, drops baselineBytes, keeps pendingOnce", () => {
    const sid = X.newSid("legacy");
    X.seedCar(sid, { baselineBytes: 5000, pendingOnce: ["pm"] });
    const { CONV } = X.stubs();
    assert.strictEqual(R().run(at(sid, "n1"), [CONV]), null);
    const c = X.readCar(sid);
    assert.deepStrictEqual([c.count, "baselineBytes" in c, c.pendingOnce], [1, false, ["pm"]]);
    X.runSeq(R().run, sid, TX, X.ids("n", 2, 9), [CONV]);
    assert.strictEqual(R().run(at(sid, "n10"), [CONV]), "CONV-TEXT");
  });
  test("corrupt or non-object sidecar: no throw, read as empty, rewritten valid", () => {
    for (const bad of ["{not json", "[1,2]", ""]) {
      const sid = X.newSid("corrupt");
      X.seedCar(sid, bad);
      const { CONV } = X.stubs();
      assert.strictEqual(R().run(at(sid, "a"), [CONV]), null);
      assert.strictEqual(X.readCar(sid).count, 1, JSON.stringify(bad));
      const sid2 = X.newSid("corrupt-claim");
      X.seedCar(sid2, bad);
      assert.strictEqual(L().claimPrefix(at(sid2, "a")), true, `a corrupt ledger reads as empty: call 1 is not due, so it is prefixed (${JSON.stringify(bad)})`);
      const c2 = X.readCar(sid2);
      assert.deepStrictEqual([c2 && c2.count, c2 && c2.calls.length, c2 && c2.calls[0].prefixed], [1, 1, true], JSON.stringify(c2));
    }
  });
}

function boundsAndSubagent({ X, R, at, TX }) {
  test("40 calls keep at most CALLS_KEPT (32) records and emit on every 10th", () => {
    const sid = X.newSid("bound");
    const { CONV } = X.stubs();
    const outs = X.runSeq(R().run, sid, TX, X.ids("b", 1, 40), [CONV]);
    assert.strictEqual(outs.filter((o) => o === "CONV-TEXT").length, 4);
    const c = X.readCar(sid);
    assert.ok(c.calls.length <= 32, `calls.length ${c.calls.length}`);
    assert.deepStrictEqual([c.count, c.epoch], [0, 4]);
  });
  test("a subagent call is neither counted nor decided", () => {
    const sid = X.newSid("sub");
    X.seedCar(sid, { count: 9, epoch: 0, calls: [] });
    const { CONV } = X.stubs();
    assert.strictEqual(R().run(at(sid, "s1", { agent_id: "agent-1" }), [CONV]), null);
    const c = X.readCar(sid);
    assert.deepStrictEqual([c.count, c.calls.length], [9, 0]);
  });
  test("an event other than PostToolUse / UserPromptSubmit changes nothing", () => {
    const sid = X.newSid("event");
    X.seedCar(sid, { count: 9, epoch: 0, calls: [] });
    const { CONV } = X.stubs();
    assert.strictEqual(R().run(at(sid, "e1", { hook_event_name: "Stop" }), [CONV]), null);
    assert.strictEqual(X.readCar(sid).count, 9);
  });
}

function missingFields({ X, R, L, at }) {
  test("null / non-object input, missing or unsafe session_id: null, no throw, nothing written", () => {
    const { CONV } = X.stubs();
    for (const bad of [null, "x", {}, at(undefined, "a"), at("../evil", "a")]) {
      assert.strictEqual(R().run(bad, [CONV]), null, JSON.stringify(bad));
      assert.strictEqual(L().claimPrefix(bad), null, `no ledger record is possible, so the caller prefixes: ${JSON.stringify(bad)}`);
    }
    assert.strictEqual(fs.existsSync(X.ctlDir("../evil")), false);
  });
  test("missing tool_use_id or transcript_path: no throw and the sidecar stays valid", () => {
    const sid = X.newSid("partial");
    const { CONV } = X.stubs();
    // No tool_use_id: no per-call record, so claimPrefix fails open (null). No transcript_path: the call
    // is still counted (detection is skipped) and, not being due, is prefixed once.
    for (const [inp, want] of [[at(sid, undefined), null], [at(sid, "t1", { transcript_path: undefined }), true]]) {
      const out = R().run(inp, [CONV]);
      assert.ok(out === null || typeof out === "string");
      assert.strictEqual(L().claimPrefix(inp), want, JSON.stringify(inp));
    }
    const c = X.readCar(sid);
    assert.ok(c === null || Number.isInteger(c.count), JSON.stringify(c));
  });
}

function updateSidecarContract({ X }) {
  const SUF = "f3280-probe.json";
  const CS = () => X.lib("control-sidecar.js");
  test("fn(cur) -> {patch, result}: the patch is merged and the result returned; missing / corrupt reads as {}", () => {
    const sid = X.newSid("us");
    X.seedCar(sid, { a: 1 }, SUF);
    let seen;
    assert.strictEqual(CS().updateSidecar(sid, SUF, (cur) => { seen = cur; return { patch: { b: 2 }, result: "ok" }; }), "ok");
    assert.deepStrictEqual([seen, X.readCar(sid, SUF)], [{ a: 1 }, { a: 1, b: 2 }]);
    for (const start of [null, "{bad"]) {
      const s2 = X.newSid("us-empty");
      if (start !== null) X.seedCar(s2, start, SUF);
      assert.strictEqual(CS().updateSidecar(s2, SUF, (cur) => { seen = cur; return { patch: { c: 3 }, result: 1 }; }), 1);
      assert.deepStrictEqual([seen, X.readCar(s2, SUF)], [{}, { c: 3 }]);
    }
  });
  test("an unchanged patch does not write; null from fn or an undefined result returns null", () => {
    const sid = X.newSid("us-nowrite");
    X.seedCar(sid, { a: 1 }, SUF);
    const old = new Date(Date.now() - 60000);
    fs.utimesSync(X.carPath(sid, SUF), old, old);
    const mtime = fs.statSync(X.carPath(sid, SUF)).mtimeMs;
    assert.strictEqual(CS().updateSidecar(sid, SUF, () => ({ patch: { a: 1 }, result: "same" })), "same");
    assert.strictEqual(fs.statSync(X.carPath(sid, SUF)).mtimeMs, mtime);
    assert.strictEqual(CS().updateSidecar(sid, SUF, () => null), null);
    assert.strictEqual(CS().updateSidecar(sid, SUF, () => ({ patch: { z: 1 } })), null);
    assert.deepStrictEqual(X.readCar(sid, SUF), { a: 1, z: 1 }, "the patch is still written when result is undefined");
  });
  test("never throws: an invalid sid, a throwing fn and a held lock (lockWaitMs) all return null", () => {
    let called = 0;
    const fn = () => { called++; return { patch: { a: 2 }, result: "x" }; };
    assert.strictEqual(CS().updateSidecar("../evil", SUF, fn), null);
    const sid = X.newSid("us-fail");
    assert.strictEqual(CS().updateSidecar(sid, SUF, () => { throw new Error("boom"); }), null);
    const release = X.holdLock(sid, SUF);
    const t0 = Date.now();
    try { assert.strictEqual(CS().updateSidecar(sid, SUF, fn, { lockWaitMs: 200 }), null); } finally { release(); }
    assert.ok(Date.now() - t0 < 1500, `bounded by lockWaitMs (${Date.now() - t0} ms)`);
    assert.strictEqual(called, 0, "fn never runs without the lock or with an invalid sid");
  });
}

module.exports = { pendingOnce, sidecarShapes, boundsAndSubagent, missingFields, updateSidecarContract };
