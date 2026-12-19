"use strict";
// S5 cases of tests/bin/feature-3056-peer-address.js: the pure resolver hooks/lib/peer-address.js resolve(), stage by
// stage — decides / goes on to the next stage / stops. No case markers (the dispatcher holds them).
const { test } = require("node:test");
const assert = require("node:assert");
const W = require("./world");

const PA = W.load("hooks/lib/peer-address.js");
const LP = W.load("hooks/lib/peer-address/listing-parser.js");
const SFX = `sid-${W.TARGET.slice(0, 8)}`;
const ROW_SUFFIX = { name: `#5 Work ${SFX}`, ref: "a1a1a1" };
const ROW_OTHER = { name: "#7 Other sid-9f8e7d6c", ref: "b2b2b2" };
const ROW_MANUAL = { name: "my manual name", ref: "e5e5e5" };
const SAME_A = { name: "#9 Same", ref: "c3c3c3" };
const SAME_B = { name: "#9 Same", ref: "d4d4d4" };
const ENTRY_SAME = [{ sessionId: W.TARGET, name: "#9 Same", updatedAt: W.NOW - 5000 }];
const EPOCH = W.NOW - 600000;

// call(o) -> resolve() over rows / records / failed / sessions / policy.
function call(o = {}) {
  return PA.resolve({
    sid: W.TARGET, listing: LP.parseAgentsList(W.listingText(o.rows || [])), failed: o.failed || [], now: W.NOW,
    records: W.recordsOf(o.rec || {}), sessions: o.sessions || "unavailable", policy: o.policy,
  });
}
const show = (r) => JSON.stringify(r);
function decided(r, stage, refOrAddr) {
  assert.strictEqual(W.stageNo(r), stage, `stage ${stage} expected: ${show(r)}`);
  assert.ok(typeof r.destination === "string" && r.destination.includes(refOrAddr), `destination with ${refOrAddr}: ${show(r)}`);
  assert.ok(!r.probe && !r.stop, show(r));
}
function stopped(r) {
  assert.ok(r && typeof r.stop === "string" && r.stop !== "", `a stop reason expected: ${show(r)}`);
  assert.strictEqual(r.destination, undefined, `a guessed destination: ${show(r)}`);
}
const ledgerAfter = { ref: ROW_MANUAL.ref, at: EPOCH + 1000 };

function stage0() {
  test("S5 (0) an address record decides stage 0 with the record's address as is, plus a next-on-send-failure", () => {
    const r = call({ rows: [ROW_SUFFIX], rec: { address: "uds:/tmp/t.sock", epochAt: EPOCH }, policy: { STAGE0_ENABLED: true } });
    assert.strictEqual(W.stageNo(r), 0, show(r));
    assert.strictEqual(r.destination, "uds:/tmp/t.sock", `exactly one uds: prefix: ${show(r)}`);
    assert.ok(r.nextOnSendFailure, `nextOnSendFailure expected: ${show(r)}`);
  });
  test("S5 (0) failed [0] goes on from stage 1", () => {
    const r = call({ rows: [ROW_MANUAL], failed: [0], rec: { address: "uds:/tmp/t.sock", epochAt: EPOCH, ledger: ledgerAfter }, policy: { STAGE0_ENABLED: true } });
    decided(r, 1, ROW_MANUAL.ref);
  });
  test("S5 (0) STAGE0_ENABLED=false skips stage 0", () => {
    const r = call({ rows: [ROW_MANUAL], rec: { address: "uds:/tmp/t.sock", epochAt: EPOCH, ledger: ledgerAfter }, policy: { STAGE0_ENABLED: false } });
    decided(r, 1, ROW_MANUAL.ref);
  });
  test("S5 (0) failed [0] with nothing else to go on stops, never resending to the address", () => {
    stopped(call({ rows: [ROW_OTHER], failed: [0], rec: { address: "uds:/tmp/t.sock", epochAt: EPOCH }, policy: { STAGE0_ENABLED: true } }));
  });
}

function stage1() {
  test("S5 (1) a ledger row written after the epoch whose ref is listed once decides stage 1", () => {
    decided(call({ rows: [ROW_MANUAL, ROW_OTHER], rec: { epochAt: EPOCH, ledger: ledgerAfter } }), 1, ROW_MANUAL.ref);
  });
  test("S5 (1) after a compact SessionStart, a ledger row from before it does not decide (goes on to the suffix)", () => {
    const rec = { epochAt: EPOCH, epochSource: "compact", ledger: { ref: ROW_MANUAL.ref, at: EPOCH - 1000 } };
    decided(call({ rows: [ROW_MANUAL, ROW_SUFFIX], rec }), 4, ROW_SUFFIX.ref);
  });
  test("S5 (1) a ledger ref listed on two rows does not decide stage 1 (goes on to the suffix)", () => {
    const dup = { name: "#8 Dup ref", ref: ROW_MANUAL.ref };
    const listing = LP.parseAgentsList(W.listingText([ROW_MANUAL, dup, ROW_SUFFIX]));
    assert.strictEqual(listing.filter((e) => e.ref === ROW_MANUAL.ref).length, 2, `fixture: the listing keeps both rows of ref ${ROW_MANUAL.ref}: ${show(listing)}`);
    decided(call({ rows: [ROW_MANUAL, dup, ROW_SUFFIX], rec: { epochAt: EPOCH, ledger: ledgerAfter } }), 4, ROW_SUFFIX.ref);
  });
  test("S5 (1) a ledger ref listed on two rows with nothing later to go on stops, never picking one of them", () => {
    stopped(call({ rows: [ROW_MANUAL, { name: "#8 Dup ref", ref: ROW_MANUAL.ref }], rec: { epochAt: EPOCH, ledger: ledgerAfter } }));
  });
  test("S5 (1) a ledger ref that is not listed goes on to the next stage", () => {
    decided(call({ rows: [ROW_SUFFIX], rec: { epochAt: EPOCH, ledger: { ref: "fafafa", at: EPOCH + 1000 } } }), 4, ROW_SUFFIX.ref);
  });
}

function stage2() {
  test("S5 (2) a sessions entry whose name is listed once decides stage 2", () => {
    const sessions = [{ sessionId: W.TARGET, name: "#5 Named", updatedAt: W.NOW - 5000 }];
    decided(call({ rows: [{ name: "#5 Named", ref: "f6f6f6" }, ROW_OTHER], sessions }), 2, "f6f6f6");
  });
}

function stage3() {
  const pend = (expires) => [{ dest: `${SAME_A.name} [${SAME_A.ref}]`, nonce: "nonce-a", expires: W.iso(expires) }, { dest: `${SAME_B.name} [${SAME_B.ref}]`, nonce: "nonce-b", expires: W.iso(expires) }];
  test("S5 (3) two idle rows with the same name get one fresh nonce each", () => {
    const r = call({ rows: [SAME_A, SAME_B], sessions: ENTRY_SAME, policy: { PROBE_ENABLED: true } });
    assert.ok(r.probe && Array.isArray(r.probe.candidates), show(r));
    const c = r.probe.candidates;
    assert.strictEqual(c.length, 2, show(r));
    assert.ok(c.some((x) => x.dest.includes(SAME_A.ref)) && c.some((x) => x.dest.includes(SAME_B.ref)), show(r));
    assert.ok(c.every((x) => typeof x.nonce === "string" && x.nonce.length >= 8) && c[0].nonce !== c[1].nonce, show(r));
  });
  // "waiting" stands for a row that waits on the user; its real ListAgents spelling is not observed yet.
  for (const state of ["busy", "waiting"]) {
    test(`S5 (3) a ${state} row gets no nonce`, () => {
      const rows = [SAME_A, Object.assign({ state }, SAME_B)];
      const listed = LP.parseAgentsList(W.listingText(rows)).find((e) => e.ref === SAME_B.ref);
      assert.strictEqual(listed && listed.state, state, `fixture: the listing keeps the state: ${show(listed)}`);
      const r = call({ rows, sessions: ENTRY_SAME, policy: { PROBE_ENABLED: true } });
      const c = (r.probe && r.probe.candidates) || [];
      assert.ok(c.length === 1 && c[0].dest.includes(SAME_A.ref), show(r));
    });
  }
  test("S5 (3) an answer from the target sid to a candidate's nonce decides stage 3", () => {
    const answers = { "nonce-b": { sid: W.TARGET, at: W.iso(W.NOW - 1000) }, "nonce-a": { sid: W.uuid("77777777"), at: W.iso(W.NOW - 1000) } };
    decided(call({ rows: [SAME_A, SAME_B], sessions: ENTRY_SAME, rec: { pending: pend(W.NOW + 30000), answers }, policy: { PROBE_ENABLED: true } }), 3, SAME_B.ref);
  });
  test("S5 (3) with pending nonces unanswered, a second call issues no new nonce (probes do not pile up)", () => {
    const r = call({ rows: [SAME_A, SAME_B], sessions: ENTRY_SAME, rec: { pending: pend(W.NOW + 30000) }, policy: { PROBE_ENABLED: true } });
    assert.deepStrictEqual(W.newNonces(r, ["nonce-a", "nonce-b"]), [], show(r));
    assert.strictEqual(r.destination, undefined, show(r));
  });
  test("S5 (3) pending past PROBE_TTL_MS (60 s) with idle candidates issues fresh nonces again", () => {
    const r = call({ rows: [SAME_A, SAME_B], sessions: ENTRY_SAME, rec: { pending: pend(W.NOW - 61000) }, policy: { PROBE_ENABLED: true } });
    assert.ok(r.probe && Array.isArray(r.probe.candidates), show(r));
    const fresh = W.newNonces(r, ["nonce-a", "nonce-b"]);
    assert.strictEqual(fresh.length, 2, `one fresh nonce per idle candidate: ${show(r)}`);
    assert.strictEqual(r.destination, undefined, show(r));
  });
  test("S5 (3) expired pending and no sendable candidate go on to (4) and then stop", () => {
    const rows = [Object.assign({ state: "busy" }, SAME_A), Object.assign({ state: "busy" }, SAME_B)];
    const r = call({ rows, sessions: ENTRY_SAME, rec: { pending: pend(W.NOW - 1000) }, policy: { PROBE_ENABLED: true } });
    assert.deepStrictEqual(W.newNonces(r, []), [], show(r));
    stopped(r);
  });
  test("S5 (3) PROBE_ENABLED=false never probes: same names with no suffix stop", () => {
    const r = call({ rows: [SAME_A, SAME_B], sessions: ENTRY_SAME, policy: { PROBE_ENABLED: false } });
    assert.ok(!r.probe, show(r));
    stopped(r);
  });
}

function stage45() {
  test("S5 (4) the sid- suffix decides stage 4 when nothing earlier did", () => {
    decided(call({ rows: [ROW_OTHER, ROW_SUFFIX] }), 4, ROW_SUFFIX.ref);
  });
  test("S5 (5) nothing to go on stops with a reason and no destination", () => {
    stopped(call({ rows: [ROW_OTHER, ROW_MANUAL] }));
  });
  test("S5 the resolver is pure: the same input gives the same result", () => {
    const o = { rows: [ROW_MANUAL, ROW_OTHER], rec: { epochAt: EPOCH, ledger: ledgerAfter } };
    assert.deepStrictEqual(call(o), call(o));
  });
}

// #3056 p3 R1-2: a session whose address was recorded later by another sid is over; the resolver stops before stage 0
// with {stop:"superseded", supersededBy, hint}, whatever STAGE0_ENABLED and failed say, and tries no later stage.
function superseded() {
  const NEWER = W.uuid("5e5e5e5e");
  // Every later stage could decide here: a ledger row newer than the epoch listed once (1) and the sid- suffix row (4).
  const over = { address: "uds:/tmp/t.sock", epochAt: EPOCH, ledger: ledgerAfter, addressIndex: { sid: NEWER, at: W.NOW - 1000 } };
  const runs = [["STAGE0_ENABLED=true", { policy: { STAGE0_ENABLED: true } }], ["STAGE0_ENABLED=false", { policy: { STAGE0_ENABLED: false } }], ["failed [0]", { failed: [0], policy: { STAGE0_ENABLED: true } }]];
  for (const [label, extra] of runs) {
    test(`S5 R1 (superseded) an index newer than the record, of another sid, stops before every stage (${label})`, () => {
      const r = call(Object.assign({ rows: [ROW_MANUAL, ROW_SUFFIX], rec: over }, extra));
      assert.strictEqual(r && r.stop, "superseded", show(r));
      assert.strictEqual(r.supersededBy, NEWER, show(r));
      assert.strictEqual(r.destination, undefined, `a destination despite superseded: ${show(r)}`);
      assert.ok(!r.probe, show(r));
      assert.ok(typeof r.hint === "string" && r.hint.includes(NEWER), `the hint names the newer sid: ${show(r)}`);
    });
  }
  test("S5 R1 (superseded) an index of the same sid does not stop: stage 0 decides", () => {
    const rec = Object.assign({}, over, { addressIndex: { sid: W.TARGET, at: W.NOW - 1000 } });
    const r = call({ rows: [ROW_SUFFIX], rec, policy: { STAGE0_ENABLED: true } });
    assert.notStrictEqual(r && r.stop, "superseded", show(r));
    assert.strictEqual(W.stageNo(r), 0, show(r));
    assert.strictEqual(r.destination, "uds:/tmp/t.sock", show(r));
  });
  test("S5 R1 (superseded) an index older than the record does not stop: stage 0 decides", () => {
    const rec = Object.assign({}, over, { addressIndex: { sid: W.uuid("5e5e5e5e"), at: W.NOW - 120000 } });
    const r = call({ rows: [ROW_SUFFIX], rec, policy: { STAGE0_ENABLED: true } });
    assert.notStrictEqual(r && r.stop, "superseded", show(r));
    assert.strictEqual(W.stageNo(r), 0, show(r));
  });
  test("S5 R1 (superseded) no index (null) leaves the stages as before", () => {
    const r = call({ rows: [ROW_SUFFIX], rec: { address: "uds:/tmp/t.sock", epochAt: EPOCH }, policy: { STAGE0_ENABLED: true } });
    assert.strictEqual(W.stageNo(r), 0, show(r));
  });
}

module.exports = { stage0, stage1, stage2, stage3, stage45, superseded };
