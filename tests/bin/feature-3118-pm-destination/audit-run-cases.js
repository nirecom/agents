"use strict";
// resolveAuditRun(): the hand-off of an armed plan audit's destination. Never writes the record.
const X = require("./ctx");

const { PD, P, full, partial, whole, recordOf, bytes, putRecord, brief } = X;
const pm = (id, name) => ({ id, name, session_id: P.uuid() });
const A = pm("pm-aaaaaaaaaa", "PM-alpha");
const B = pm("pm-bbbbbbbbbb", "PM-beta");
const C = pm("pm-cccccccccc", "PM-gamma");
const NOID = pm(null, "PM-noid");
const B_NEXT = Object.assign({}, B, { session_id: P.uuid() });
const rec = (p) => recordOf(p, A, B);

// dest: the PM the run was armed for; once: the finding carries the mark; want: a PM, or the reason of an ask.
const CASES = [
  { name: "unmarked, one candidate: the same PM", dest: B, lookup: full(B), want: B },
  { name: "unmarked, several: the recorded PM", dest: B, record: rec(B), lookup: full(A, B), want: B },
  { name: "unmarked, the record broke after the arm", dest: B, record: "{ not json", lookup: full(A, B), want: "record-unreadable" },
  { name: "unmarked, the record now names another PM", dest: B, record: rec(A), lookup: full(A, B), want: "run-destination-changed" },
  { name: "unmarked, the candidate set changed", dest: B, record: rec(B), lookup: full(A, B, C), want: "several-assigned-pms" },
  { name: "unmarked, no record", dest: B, lookup: full(A, B), want: "several-assigned-pms" },
  { name: "unmarked, the lookup now fails in part", dest: B, record: rec(B), lookup: partial(B), want: "lookup-failed" },
  { name: "unmarked, the lookup now fails as a whole", dest: B, record: rec(B), lookup: whole("timeout"), want: "lookup-failed" },
  { name: "unmarked, an id-less candidate appeared", dest: B, record: rec(B), lookup: full(B, NOID), want: "pm-id-missing" },
  { name: "unmarked, the one candidate is another PM", dest: B, lookup: full(A), want: "run-destination-changed" },
  { name: "unmarked, nobody is assigned any more", dest: B, lookup: full(), want: "run-destination-changed" },
  { name: "marked, the lookup still fails in part", dest: B, once: true, lookup: partial(A, B), want: B },
  { name: "marked, the lookup recovered and the record names another PM", dest: B, once: true, record: rec(A), lookup: full(A, B), want: B },
  { name: "marked, the lookup recovered without a record", dest: B, once: true, lookup: full(A, B), want: B },
  { name: "marked, an id-less PM", dest: NOID, once: true, lookup: full(A, NOID), want: NOID },
  { name: "marked, the PM left the candidates", dest: B, once: true, record: rec(A), lookup: full(A, C), want: "run-destination-changed" },
  { name: "marked, the PM left the candidates of a partial failure", dest: B, once: true, lookup: partial(A), want: "run-destination-changed" },
  { name: "marked, the lookup fails as a whole", dest: B, once: true, lookup: whole("timeout"), want: "lookup-failed" },
  { name: "marked, handed over to the PM's next session", dest: B, once: true, handover: B_NEXT, record: rec(A), lookup: full(A, B_NEXT), want: B_NEXT },
  { name: "no destination was recorded for the run", lookup: full(B), want: "run-destination-missing" },
];

function register({ test, assert, F }) {
  for (const c of CASES) {
    test(`audit run: ${c.name}`, () => {
      const sid = F.target([3901]);
      const run = F.arm(sid);
      if (c.dest) F.addFindings(sid, [P.W().destFinding(run, c.dest.session_id, { once: Boolean(c.once) })]);
      if (c.handover) F.dest(sid, run, c.handover.session_id);
      if (c.record) putRecord(sid, c.record);
      const before = bytes(sid);
      const r = PD().resolveAuditRun(sid, run, { timeoutMs: 1000, lookup: () => c.lookup });
      if (typeof c.want === "string") {
        assert.deepStrictEqual([r.dest, r.reason], ["ask", c.want], brief(r));
      } else {
        assert.strictEqual(r.dest, "pm", brief(r));
        assert.strictEqual(r.pm.session_id, c.want.session_id, brief(r));
      }
      assert.strictEqual(r.recorded, false, brief(r));
      assert.strictEqual(bytes(sid), before, "the record is untouched");
    });
  }
}

module.exports = { register };
