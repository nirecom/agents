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

// #3056 p3 R3a (a)(f): only "(… <n> more not shown — … )" marks a cut-off dump; the rows before it are read and the
// array carries truncated: true. Any other unknown line still nulls the dump.
function truncatedParser() {
  const OWN = { name: `#1 Caller sid-${W.CALLER.slice(0, 8)}`, ref: "0c0c0c" };
  const want = [[OWN.name, OWN.ref, true], [ROW_SUFFIX.name, ROW_SUFFIX.ref, undefined], [ROW_OTHER.name, ROW_OTHER.ref, undefined]];
  for (const n of [7, 60, 125]) {
    test(`R3a (a) a dump ending in the truncation line (${n} more) parses with truncated: true`, () => {
      const list = LP.parseAgentsList(W.truncatedText([ROW_SUFFIX, ROW_OTHER], OWN, n));
      assert.ok(Array.isArray(list), `the cut-off dump is unparsable: ${show(list)}`);
      assert.strictEqual(list.truncated, true, `truncated is not set: ${show(list)}`);
      assert.deepStrictEqual(list.map((e) => [e.name, e.ref, e.own]), want);
    });
  }
  test("R3a (a) ownRow reads the own row of a cut-off dump", () => {
    assert.deepStrictEqual(LP.ownRow(W.truncatedText([ROW_OTHER], OWN)), { name: OWN.name, ref: OWN.ref });
  });
  test("R3a (a) control: a dump without the truncation line has no truncated: true", () => {
    const list = LP.parseAgentsList(W.listingText([ROW_SUFFIX, ROW_OTHER], OWN));
    assert.ok(Array.isArray(list) && list.truncated !== true, show(list));
  });
  const line = W.truncationLine(60);
  // [label, the line put where the truncation line goes]
  const NEAR = [
    ["no opening parenthesis", line.slice(1)],
    ["no closing parenthesis", line.slice(0, -1)],
    ["text after the closing parenthesis", `${line} extra`],
    ["text before the opening parenthesis", `note ${line}`],
    ["a count that is not a number", line.replace("60", "many")],
    ["no count", line.replace("… 60 more", "… more")],
    ["three dots instead of the ellipsis", line.replace("…", "...")],
    ["a different phrase than \"more not shown\"", line.replace("more not shown", "more hidden")],
    ["no em dash after \"not shown\"", line.replace("not shown —", "not shown,")],
  ];
  for (const [label, near] of NEAR) {
    test(`R3a (f) a near-miss truncation line (${label}) leaves the dump unparsable`, () => {
      const text = `${W.listingText([ROW_OTHER], OWN)}\n${near}\n`;
      assert.strictEqual(LP.parseAgentsList(text), null, `read as a listing: ${near}`);
    });
  }
}

// #3056 p3 R3a (c)(d): on a cut-off dump the sessions entry (2) never decides — the same name may sit on a later page
// as another session; (0), (1), (3) and (4) are unchanged. Nothing decided -> {stop:"list-truncated", hint}.
function truncatedResolve() {
  function cut(o = {}) {
    const listing = LP.parseAgentsList(W.truncatedText(o.rows || []));
    assert.ok(listing && listing.truncated === true, `fixture: the cut-off dump parses with truncated: true: ${show(listing)}`);
    return PA.resolve({
      sid: W.TARGET, listing, failed: o.failed || [], now: W.NOW,
      records: W.recordsOf(o.rec || {}), sessions: o.sessions || "unavailable", policy: o.policy,
    });
  }
  const NAMED = { name: "#5 Named", ref: "f6f6f6" };
  const ENTRY = [{ sessionId: W.TARGET, name: NAMED.name, updatedAt: W.NOW - 5000 }];
  test("R3a (c) a cut-off dump: an address record decides stage 0", () => {
    const r = cut({ rows: [NAMED], sessions: ENTRY, rec: { address: "uds:/tmp/t.sock", epochAt: EPOCH }, policy: { STAGE0_ENABLED: true } });
    assert.strictEqual(W.stageNo(r), 0, show(r));
    assert.strictEqual(r.destination, "uds:/tmp/t.sock", show(r));
  });
  test("R3a (c) a cut-off dump: a ledger row newer than the epoch decides stage 1", () => {
    decided(cut({ rows: [ROW_MANUAL, NAMED], sessions: ENTRY, rec: { epochAt: EPOCH, ledger: ledgerAfter }, policy: { STAGE0_ENABLED: false } }), 1, ROW_MANUAL.ref);
  });
  test("R3a (c) a cut-off dump: the sid- suffix decides stage 4 even when the sessions entry names a listed row", () => {
    decided(cut({ rows: [NAMED, ROW_SUFFIX], sessions: ENTRY }), 4, ROW_SUFFIX.ref);
  });
  test("R3a (d) a cut-off dump where only the sessions entry name matches stops list-truncated with a hint", () => {
    const r = cut({ rows: [NAMED, ROW_OTHER], sessions: ENTRY });
    assert.strictEqual(r && r.stop, "list-truncated", show(r));
    assert.strictEqual(r.destination, undefined, `a destination from a cut-off dump: ${show(r)}`);
    assert.ok(typeof r.hint === "string" && /truncat|cut off/i.test(r.hint) && /ListAgents/.test(r.hint), `the hint: ${show(r)}`);
  });
  test("R3a (d) a cut-off dump keeps the entry's own reason: two rows of the entry name stop ambiguous", () => {
    const r = cut({ rows: [SAME_A, SAME_B], sessions: ENTRY_SAME, policy: { PROBE_ENABLED: false } });
    assert.strictEqual(r && r.stop, "ambiguous", show(r));
  });
  test("R3a (c) a cut-off dump: same-name idle rows are still probed (stage 3 unchanged)", () => {
    const r = cut({ rows: [SAME_A, SAME_B], sessions: ENTRY_SAME, policy: { PROBE_ENABLED: true } });
    assert.ok(r.probe && Array.isArray(r.probe.candidates) && r.probe.candidates.length === 2, show(r));
  });
  test("R3a (e) control: the same rows without the truncation line decide stage 2", () => {
    decided(call({ rows: [NAMED, ROW_OTHER], sessions: ENTRY }), 2, NAMED.ref);
  });
}

module.exports = { stage0, stage1, stage2, stage3, stage45, superseded, truncatedParser, truncatedResolve };
