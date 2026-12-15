"use strict";
// Fragment of tests/hooks/feature-3228-session-census.js: the session-kind cases (T-C10..12) and the reservation
// subtraction cases (T-C13..17) of the #3228 detail plan (decision 2). No case markers: the dispatcher wraps each call.
// ctx: the dispatcher's fixtures (session, useSessions, live, count, rec, writeReservations, ...).

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

module.exports = function reservationCases(ctx) {
  const { C, Q, P, session, useSessions, live, count, nextDir, rec, writeReservations, RES_FILE } = ctx;
  const ago = (ms) => new Date(Date.now() - ms).toISOString();
  // headerOf() -> the first line of a pml2 QCD-KPI block over an empty ledger dir.
  const headerOf = () => {
    const stateDir = nextDir("agents-state");
    fs.mkdirSync(path.join(stateDir, "logs"), { recursive: true });
    process.env.AGENTS_STATE_DIR = stateDir;
    return String(Q.renderQcdKpiBlock(new Date(), { level: "pml2" })).split("\n")[0];
  };
  // claimant(kind, alive) -> a seeded sid of kind registered live (or dead) in a fresh sessions dir.
  const claimant = (kind, alive = true) => { const sid = session(kind); useSessions([[{ sid }, alive]]); return sid; };

  return {
    kinds() {
      test("T-C10 a merged workflow (merge_to_main complete) is not counted", () => {
        useSessions([["merged", true], ["wf", true]]);
        assert.deepStrictEqual(C.takeCensus(), count(1, 0, 6));
      });
      test("T-C10 counterpart: workflow_init not complete (pending) is not counted", () => {
        useSessions([["pending", true]]);
        assert.deepStrictEqual(C.takeCensus(), count(0, 0, 7));
      });
      test("T-C11 a session with its own workflow_aborted is not counted", () => {
        useSessions([["aborted", true], ["wf", true]]);
        assert.deepStrictEqual(C.takeCensus(), count(1, 0, 6));
      });
      test("T-C11 counterpart: a workflow_aborted only in the session-upstream copy (seq <= upstream_copy_seq) is counted", () => {
        useSessions([["copied-abort", true]]);
        assert.deepStrictEqual(C.takeCensus(), count(1, 0, 6));
      });
      test("T-C12 a reinit-entry cycle_boundary after merge (before the new workflow_init) is not counted", () => {
        useSessions([["reinit", true]]);
        assert.deepStrictEqual(C.takeCensus(), count(0, 0, 7));
      });
      test("T-C12 counterpart: a reopened cycle (workflow_init complete again) is counted", () => {
        useSessions([["reopened", true]]);
        assert.deepStrictEqual(C.takeCensus(), count(1, 0, 6));
      });
    },

    reserved() {
      test("T-C13 one valid unclaimed reservation is subtracted, and the pml2 header shows reserved=1", () => {
        useSessions([["pm", true], ["wf", true]]);
        writeReservations([rec("o/census#7401")]);
        assert.deepStrictEqual(C.takeCensus(), count(1, 1, 4, 1));
        assert.strictEqual(headerOf(), "[qcd-kpi qcd_max_fixer_sessions=4 max=7 workflow=1 pm=1 reserved=1]");
      });
      test("T-C13 an expired reservation is ignored", () => {
        useSessions([["wf", true]]);
        writeReservations([rec("o/census#7401", { reserved_at: ago(13 * 3600 * 1000), expires_at: ago(3600 * 1000) })]);
        assert.deepStrictEqual(C.takeCensus(), count(1, 0, 6));
      });
      test("T-C13 the holder PM session being dead does not release the reservation", () => {
        useSessions([["wf", true]]);
        writeReservations([rec("o/census#7401", { holder_session: P.uuid(0x3228dead) })]);
        assert.deepStrictEqual(C.takeCensus(), count(1, 0, 5, 1));
      });
      test("T-C14 a live pending claimant keeps the reservation subtracted; once workflow, it counts as workflow instead", () => {
        const sid = claimant("pending");
        writeReservations([rec("o/census#7403", { claimed_by: sid })]);
        assert.deepStrictEqual(C.takeCensus(), count(0, 0, 6, 1));
        P.load("hooks/workflow-state").markStep(sid, "workflow_init", "complete");
        assert.deepStrictEqual(C.takeCensus(), count(1, 0, 6, 0));
      });
      test("T-C15 a claimant that is live but merged has consumed the reservation", () => {
        const sid = claimant("merged");
        writeReservations([rec("o/census#7404", { claimed_by: sid })]);
        assert.deepStrictEqual(C.takeCensus(), count(0, 0, 7));
      });
      test("T-C15 a dead claimant, or one with no sessions entry, has consumed the reservation", () => {
        const dead = claimant("wf", false);
        writeReservations([rec("o/census#7404", { claimed_by: dead })]);
        assert.deepStrictEqual(C.takeCensus(), count(0, 0, 7));
        useSessions([["pending", true]]); // another live session, not counted; the claimant has no entry
        writeReservations([rec("o/census#7404", { claimed_by: P.uuid(0x3228ab00) })]);
        assert.deepStrictEqual(C.takeCensus(), count(0, 0, 7));
      });
      test("T-C16 an unclaimed reservation whose issue a live workflow owns in pm_owner_records is not subtracted", () => {
        const sid = session("wf");
        const st = P.raw(sid);
        st.pm_owner_records = { "o/census#7402": { pm_id: null, at: new Date().toISOString() } };
        P.writeRaw(sid, st);
        useSessions([[{ sid }, true]]);
        writeReservations([rec("o/census#7402")]);
        assert.deepStrictEqual(C.takeCensus(), count(1, 0, 6));
        writeReservations([rec("o/census#7499")]);
        assert.deepStrictEqual(C.takeCensus(), count(1, 0, 5, 1), "another issue key still subtracts");
        useSessions([[{ sid }, false]]);
        writeReservations([rec("o/census#7402")]);
        assert.deepStrictEqual(C.takeCensus(), count(0, 0, 6, 1), "a dead owner does not consume the reservation");
      });
      test("T-C17 an unparsable reservations file -> {unknown: true, max: 7}", () => {
        useSessions(live("wf", 1));
        writeReservations("{not json");
        assert.deepStrictEqual(C.takeCensus(), { unknown: true, max: 7 });
      });
      // Parsable JSON whose version / reservations / record shape is not decision 1's. badRecord(o) -> a file whose one
      // record is otherwise valid but for o (an undefined value drops the key).
      const badRecord = (o) => JSON.stringify({ version: 1, reservations: [rec("o/census#7405", o)] });
      const MALFORMED = [
        ["version 2", '{"version":2,"reservations":[]}'],
        ["no version", '{"reservations":[]}'],
        ["version as a string", '{"version":"1","reservations":[]}'],
        ["reservations an object", '{"version":1,"reservations":{}}'],
        ["no reservations", '{"version":1}'],
        ["a top-level array", "[]"],
        ["a top-level null", "null"],
        ["an unparseable expires_at", badRecord({ expires_at: "not-a-date" })],
        ["a record without id", badRecord({ id: undefined })],
        ["a numeric claimed_by", badRecord({ claimed_by: 5 })],
        ["an empty-string claimed_by", badRecord({ claimed_by: "" })],
      ];
      for (const [name, text] of MALFORMED) {
        test(`T-C17 a parsable reservations file with ${name} -> {unknown: true, max: 7}, file kept`, () => {
          useSessions(live("wf", 1));
          writeReservations(text);
          assert.deepStrictEqual(C.takeCensus(), { unknown: true, max: 7 }, name);
          assert.strictEqual(fs.readFileSync(RES_FILE, "utf8"), text, `${name}: the census rewrote the file`);
        });
      }
      test("T-C17 counterpart: no reservations file -> reserved 0, and the header carries no reserved=", () => {
        useSessions(live("wf", 1));
        assert.ok(!fs.existsSync(RES_FILE));
        assert.deepStrictEqual(C.takeCensus(), count(1, 0, 6));
        assert.strictEqual(headerOf(), "[qcd-kpi qcd_max_fixer_sessions=6 max=7 workflow=1 pm=0]");
      });
    },
  };
};
