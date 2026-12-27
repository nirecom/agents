"use strict";
// decide({lookup, record, explicit}): the five rows of the destination table, both explicit forms.
const { P, PD, full, partial, whole, idsOf, okRecord, brief, sids } = require("./ctx");

const pm = (id, name) => ({ id, name, session_id: P.uuid() });
const A = pm("pm-aaaaaaaaaa", "PM-alpha");
const B = pm("pm-bbbbbbbbbb", "PM-beta");
const C = pm("pm-cccccccccc", "PM-gamma");
const TWIN = pm("pm-dddddddddd", "PM-alpha");
const NAMED_AS_A = pm("pm-eeeeeeeeee", A.id);
const NOID = pm(null, "PM-noid");
const B_NEXT = Object.assign({}, B, { session_id: P.uuid() });

const MISSING = { state: "missing" };
const UNREADABLE = { state: "unreadable" };
const writes = (p, ...cands) => ({ pm_id: p.id, candidate_ids: idsOf(...cands) });

// want: dest, row (omitted where the table fixes no row), pm, reason / pms / failure for an ask, write (default null).
const ROWS = [
  { name: "row 1: a partial failure asks among the decided candidates", lookup: partial(A, B), want: { dest: "ask", row: 1, reason: "lookup-failed", pms: [A, B] } },
  { name: "row 1: one decided candidate of a partial failure is still asked", lookup: partial(A), want: { dest: "ask", row: 1, reason: "lookup-failed", pms: [A] } },
  { name: "row 1: a partial failure outranks a matching record", lookup: partial(A, B), record: okRecord(B, A, B), want: { dest: "ask", row: 1, reason: "lookup-failed", pms: [A, B] } },
  { name: "row 1: undecided refs alone are enough, whatever decided says", lookup: Object.assign(partial(A), { decided: true }), want: { dest: "ask", row: 1, reason: "lookup-failed", pms: [A] } },
  { name: "row 1: a partial failure with {pm: id} goes to that PM, unrecorded", lookup: partial(A, B), explicit: { pm: A.id }, want: { dest: "pm", row: 1, pm: A } },
  { name: "row 1: a partial failure with {pm: name}", lookup: partial(A, B), explicit: { pm: "PM-beta" }, want: { dest: "pm", row: 1, pm: B } },
  { name: "row 1: a whole failure offers nobody and names its code", lookup: whole("timeout"), record: okRecord(B, A, B), want: { dest: "ask", row: 1, reason: "lookup-failed", failure: "timeout", pms: [] } },
  { name: "row 1: a whole failure with an explicit PM still asks", lookup: whole("gh_exec_failed"), explicit: { pm: A.id }, want: { dest: "ask", reason: "lookup-failed", failure: "gh_exec_failed", pms: [] } },
  { name: "row 1: an id-less candidate asks even when it is the only one", lookup: full(NOID), want: { dest: "ask", row: 1, reason: "pm-id-missing", pms: [NOID] } },
  { name: "row 1: an id-less candidate among others outranks a record", lookup: full(A, NOID), record: okRecord(A, A), want: { dest: "ask", row: 1, reason: "pm-id-missing", pms: [A, NOID] } },
  { name: "row 1: the id-less PM is named by {pmSession}, unrecorded", lookup: full(A, NOID), explicit: { pmSession: NOID.session_id }, want: { dest: "pm", row: 1, pm: NOID } },
  { name: "row 1: the PM with an id can be named beside an id-less one, unrecorded", lookup: full(A, NOID), explicit: { pm: A.id }, want: { dest: "pm", row: 1, pm: A } },
  { name: "row 2: nobody -> none", lookup: full(), want: { dest: "none", row: 2, pm: null } },
  { name: "row 2: nobody, with a record of old candidates -> none", lookup: full(), record: okRecord(B, A, B), want: { dest: "none", row: 2, pm: null } },
  { name: "row 2: one candidate -> that PM without asking", lookup: full(A), want: { dest: "pm", row: 2, pm: A } },
  { name: "row 2: one candidate wins over a record naming another PM", lookup: full(A), record: okRecord(B, A, B), want: { dest: "pm", row: 2, pm: A } },
  { name: "row 2: one candidate with an unreadable record is not asked", lookup: full(A), record: UNREADABLE, want: { dest: "pm", row: 2, pm: A } },
  { name: "row 2: naming the one candidate records nothing", lookup: full(A), explicit: { pm: A.id }, want: { dest: "pm", row: 2, pm: A } },
  { name: "row 3: {pm: id} records the choice with sorted ids", lookup: full(C, A, B), explicit: { pm: B.id }, want: { dest: "pm", row: 3, pm: B, write: writes(B, A, B, C) } },
  { name: "row 3: {pm: name} ignores case", lookup: full(A, B), explicit: { pm: "pm-BETA" }, want: { dest: "pm", row: 3, pm: B, write: writes(B, A, B) } },
  { name: "row 3: {pmSession} of a candidate", lookup: full(A, B), explicit: { pmSession: A.session_id }, want: { dest: "pm", row: 3, pm: A, write: writes(A, A, B) } },
  { name: "row 3: an explicit PM replaces the recorded one", lookup: full(A, B), record: okRecord(B, A, B), explicit: { pm: A.id }, want: { dest: "pm", row: 3, pm: A, write: writes(A, A, B) } },
  { name: "row 3: an explicit PM replaces an unreadable record", lookup: full(A, B), record: UNREADABLE, explicit: { pm: A.id }, want: { dest: "pm", row: 3, pm: A, write: writes(A, A, B) } },
  { name: "row 3: an exact id wins over another PM whose name is that id", lookup: full(NAMED_AS_A, A), explicit: { pm: A.id }, want: { dest: "pm", row: 3, pm: A, write: writes(A, A, NAMED_AS_A) } },
  { name: "row 4: the same set in another order goes to the recorded PM", lookup: full(B, A), record: okRecord(B, A, B), want: { dest: "pm", row: 4, pm: B } },
  { name: "row 4: the recorded PM's new session is used", lookup: full(A, B_NEXT), record: okRecord(B, A, B), want: { dest: "pm", row: 4, pm: B_NEXT } },
  { name: "row 5: no record", lookup: full(A, B), want: { dest: "ask", row: 5, reason: "several-assigned-pms", pms: [A, B] } },
  { name: "row 5: a candidate was added", lookup: full(A, B, C), record: okRecord(B, A, B), want: { dest: "ask", row: 5, reason: "several-assigned-pms", pms: [A, B, C] } },
  { name: "row 5: a candidate left while the recorded PM stays", lookup: full(A, B), record: okRecord(B, A, B, C), want: { dest: "ask", row: 5, reason: "several-assigned-pms", pms: [A, B] } },
  { name: "row 5: same set but the recorded PM is not in it", lookup: full(A, B), record: okRecord(C, A, B), want: { dest: "ask", row: 5, reason: "several-assigned-pms", pms: [A, B] } },
  { name: "row 5: an unreadable record", lookup: full(A, B), record: UNREADABLE, want: { dest: "ask", row: 5, reason: "record-unreadable", pms: [A, B] } },
  { name: "refused: {pm} matches nobody on several candidates", lookup: full(A, B), explicit: { pm: C.id }, want: { dest: "ask", reason: "audit-route-not-a-candidate", pms: [A, B] } },
  { name: "refused: {pm} matches nobody although the record would answer", lookup: full(A, B), record: okRecord(B, A, B), explicit: { pm: C.id }, want: { dest: "ask", reason: "audit-route-not-a-candidate", pms: [A, B] } },
  { name: "refused: {pm} is not the one candidate", lookup: full(A), explicit: { pm: C.id }, want: { dest: "ask", reason: "audit-route-not-a-candidate", pms: [A] } },
  { name: "refused: {pm} with no candidate", lookup: full(), explicit: { pm: C.id }, want: { dest: "ask", reason: "audit-route-not-a-candidate", pms: [] } },
  { name: "refused: {pm} matches nobody on a partial failure", lookup: partial(A), explicit: { pm: C.id }, want: { dest: "ask", reason: "audit-route-not-a-candidate", pms: [A] } },
  { name: "refused: {pmSession} matches nobody", lookup: full(A, B), explicit: { pmSession: C.session_id }, want: { dest: "ask", reason: "audit-route-not-a-candidate", pms: [A, B] } },
  { name: "refused: {pmSession} takes the whole session id, not a prefix", lookup: full(A, B), explicit: { pmSession: A.session_id.slice(0, 8) }, want: { dest: "ask", reason: "audit-route-not-a-candidate", pms: [A, B] } },
  { name: "refused: a name two candidates share", lookup: full(A, TWIN), explicit: { pm: "PM-alpha" }, want: { dest: "ask", reason: "pm-name-ambiguous", pms: [A, TWIN] } },
  { name: "refused: a shared name on a partial failure", lookup: partial(A, TWIN), explicit: { pm: "PM-alpha" }, want: { dest: "ask", reason: "pm-name-ambiguous", pms: [A, TWIN] } },
];

function register({ test, assert }) {
  for (const { name, lookup, record, explicit, want } of ROWS) {
    test(`decide ${name}`, () => {
      const r = PD().decide({ lookup, record: record || MISSING, explicit: explicit || null });
      assert.strictEqual(r.dest, want.dest, brief(r));
      if (want.row !== undefined) assert.strictEqual(r.row, want.row, brief(r));
      assert.deepStrictEqual(r.write, want.write || null, brief(r));
      assert.strictEqual(r.failure, want.failure || null, brief(r));
      if (want.dest === "ask") {
        assert.strictEqual(r.reason, want.reason, brief(r));
        assert.deepStrictEqual(sids(r.pms), sids(want.pms), brief(r));
      } else {
        assert.deepStrictEqual(r.pm, want.pm, brief(r));
      }
    });
  }
}

module.exports = { register };
