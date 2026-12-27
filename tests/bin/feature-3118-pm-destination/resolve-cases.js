"use strict";
// resolve(): what is recorded, where, and when the record stays untouched.
const fs = require("node:fs");
const X = require("./ctx");

const { PD, P, full, partial, whole, idsOf, recordOf, bytes, putRecord, blockRecord, recPath, session, downstream, brief } = X;
const pm = (id, name) => ({ id, name, session_id: P.uuid() });
const A = pm("pm-aaaaaaaaaa", "PM-alpha");
const B = pm("pm-bbbbbbbbbb", "PM-beta");
const C = pm("pm-cccccccccc", "PM-gamma");
const NOID = pm(null, "PM-noid");
// go(sid, lookup, opts) -> resolve() with a fixed owner answer.
const go = (sid, lookup, opts) => PD().resolve(sid, Object.assign({ timeoutMs: 1000, lookup: () => lookup }, opts || {}));

const BROKEN = [
  { name: "not JSON", value: "{ not json" },
  { name: "an unknown schema_version", value: Object.assign(recordOf(B, A, B), { schema_version: 2 }) },
  { name: "no schema_version", value: { pm_id: B.id, candidate_ids: idsOf(A, B) } },
  { name: "an array", value: [] },
  { name: "null", value: "null" },
  { name: "no pm_id", value: { schema_version: 1, candidate_ids: idsOf(A, B) } },
  { name: "candidate_ids that is not a list", value: Object.assign(recordOf(B, A, B), { candidate_ids: B.id }) },
];

function register({ test, assert }) {
  const toPm = (r, want, row) => {
    assert.strictEqual(r.dest, "pm", brief(r));
    assert.strictEqual(r.pm.session_id, want.session_id, brief(r));
    if (row) assert.strictEqual(r.row, row, brief(r));
  };
  const asks = (r, reason) => {
    assert.strictEqual(r.dest, "ask", brief(r));
    assert.strictEqual(r.reason, reason, brief(r));
    assert.strictEqual(r.recorded, false, brief(r));
  };

  test("W1 a choice among several is recorded once and answers the next contact", () => {
    const sid = session();
    asks(go(sid, full(B, A), { mayWrite: true }), "several-assigned-pms");
    assert.strictEqual(bytes(sid), null, "asking records nothing");
    const r = go(sid, full(B, A), { explicit: { pm: B.id }, mayWrite: true });
    toPm(r, B, 3);
    assert.strictEqual(r.recorded, true, brief(r));
    const rec = JSON.parse(bytes(sid));
    assert.deepStrictEqual([rec.schema_version, rec.pm_id, rec.candidate_ids, rec.writer_sid], [1, B.id, idsOf(A, B), sid]);
    assert.ok(Number.isFinite(Date.parse(rec.at)), rec.at);
    toPm(go(sid, full(A, B), { mayWrite: true }), B, 4);
  });
  test("W2 the public record functions agree on the path and round-trip", () => {
    const sid = session();
    assert.strictEqual(PD().recordPath(sid), recPath(sid));
    assert.strictEqual(PD().readRecord(sid).state, "missing");
    assert.strictEqual(PD().writeRecord(sid, { pm_id: B.id, candidate_ids: [B.id, A.id] }).ok, true);
    const back = PD().readRecord(sid);
    assert.strictEqual(back.state, "ok", brief(back));
    assert.deepStrictEqual([back.value.pm_id, back.value.candidate_ids], [B.id, idsOf(A, B)]);
  });
  test("W3 without mayWrite, and with once, a named PM is used and nothing is written", () => {
    for (const opts of [{}, { mayWrite: false }, { mayWrite: true, once: true }]) {
      const sid = session();
      const r = go(sid, full(A, B), Object.assign({ explicit: { pm: B.id } }, opts));
      toPm(r, B);
      assert.strictEqual(r.recorded, false, brief([opts, r]));
      assert.strictEqual(bytes(sid), null, brief(opts));
      putRecord(sid, recordOf(A, A, B));
      const before = bytes(sid);
      toPm(go(sid, full(A, B), Object.assign({ explicit: { pm: B.id } }, opts)), B);
      assert.strictEqual(bytes(sid), before, `an existing record stays as it was: ${brief(opts)}`);
    }
  });
  test("W4 a downstream session reads and writes the first session's record", () => {
    const first = session();
    go(first, full(A, B), { explicit: { pm: B.id }, mayWrite: true });
    const second = downstream(first);
    const third = downstream(first, second);
    toPm(go(third, full(A, B)), B, 4);
    go(third, full(A, B), { explicit: { pm: A.id }, mayWrite: true });
    assert.strictEqual(JSON.parse(bytes(first)).pm_id, A.id);
    assert.strictEqual(JSON.parse(bytes(first)).writer_sid, third);
    assert.strictEqual(bytes(third), null, "no second record in the downstream session's own dir");
    toPm(go(first, full(A, B)), A, 4);
    toPm(go(second, full(A, B)), A, 4);
  });
  test("W5 the record survives the PM's session change and stops at a change of the candidate set", () => {
    const sid = session();
    putRecord(sid, recordOf(B, A, B));
    const next = Object.assign({}, B, { session_id: P.uuid() });
    toPm(go(sid, full(A, next)), next, 4);
    asks(go(sid, full(A, B, C)), "several-assigned-pms");
    toPm(go(sid, full(A, B, C), { explicit: { pm: C.id }, mayWrite: true }), C, 3);
    assert.deepStrictEqual(JSON.parse(bytes(sid)).candidate_ids, idsOf(A, B, C));
  });
  for (const { name, value } of BROKEN) {
    test(`W6 a record with ${name} is unreadable: asks, and an explicit choice repairs it`, () => {
      const sid = session();
      putRecord(sid, value);
      assert.strictEqual(PD().readRecord(sid).state, "unreadable");
      asks(go(sid, full(A, B), { mayWrite: true }), "record-unreadable");
      const r = go(sid, full(A, B), { explicit: { pm: A.id }, mayWrite: true });
      toPm(r, A, 3);
      assert.strictEqual(r.recorded, true, brief(r));
      assert.strictEqual(PD().readRecord(sid).state, "ok");
    });
  }
  test("W7 a record that cannot be written asks record-write-failed; once still goes to the PM", () => {
    const sid = session();
    blockRecord(sid);
    const w = PD().writeRecord(sid, { pm_id: B.id, candidate_ids: idsOf(A, B) });
    assert.strictEqual(w.ok, false, brief(w));
    asks(go(sid, full(A, B), { explicit: { pm: B.id }, mayWrite: true }), "record-write-failed");
    const r = go(sid, full(A, B), { explicit: { pm: B.id }, mayWrite: true, once: true });
    toPm(r, B);
    assert.strictEqual(r.recorded, false, brief(r));
    assert.ok(fs.statSync(recPath(sid)).isDirectory(), "the fixture still blocks the path");
  });
  test("W8 row 1 never changes the record, and the record answers again after the lookup recovers", () => {
    const sid = session();
    putRecord(sid, recordOf(B, A, B));
    const before = bytes(sid);
    asks(go(sid, partial(A), { mayWrite: true }), "lookup-failed");
    asks(go(sid, whole("timeout"), { mayWrite: true }), "lookup-failed");
    const r = go(sid, partial(A), { explicit: { pm: A.id }, mayWrite: true });
    toPm(r, A, 1);
    assert.strictEqual(r.recorded, false, brief(r));
    toPm(go(sid, full(A, NOID), { explicit: { pmSession: NOID.session_id }, mayWrite: true }), NOID, 1);
    assert.strictEqual(bytes(sid), before);
    toPm(go(sid, full(A, B), { mayWrite: true }), B, 4);
  });
  test("W9 rows 1 and 2 create no record", () => {
    const sid = session();
    go(sid, partial(A, B), { explicit: { pm: A.id }, mayWrite: true });
    go(sid, full(A), { explicit: { pm: A.id }, mayWrite: true });
    go(sid, full(A), { mayWrite: true });
    go(sid, full(), { mayWrite: true });
    assert.strictEqual(bytes(sid), null);
  });
  test("W10 the injected lookup gets the session and the caller's time bound, once", () => {
    const sid = session();
    const seen = [];
    PD().resolve(sid, { timeoutMs: 4321, lookup: (s, o) => { seen.push([s, o.timeoutMs]); return full(A); } });
    assert.deepStrictEqual(seen, [[sid, 4321]]);
  });
}

module.exports = { register };
