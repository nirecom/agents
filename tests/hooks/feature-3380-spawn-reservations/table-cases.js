"use strict";
// Fragment of tests/hooks/feature-3380-spawn-reservations.js: the seven states of a spawn reservation against the five
// things that read them. Every failure message starts with "<state> / <column>". No case markers here.

const { test } = require("node:test");
const assert = require("node:assert");

module.exports = function tableCases(w) {
  const { ISSUE, SECOND, PAST } = w;
  // held(sp) -> writes one spawn record and returns it.
  const held = (sp) => { const r = w.spawnRec(sp); w.write([r]); return r; };
  const priors = () => [w.fixerRec(ISSUE), w.fixerRec(SECOND)];
  // bound(kind, sp, o) -> a live session of that kind whose first 8 digits are the record's ID.
  const bound = (kind, sp = {}, o = {}) => { const sid = w.live(kind, o); return held(Object.assign({ short_id: sid.slice(0, 8) }, sp)); };
  const gone = (state, sp = {}) => { const id = w.sid().slice(0, 8); if (state) w.backgroundRecord(id, typeof state === "string" ? { state } : state.text); return held(Object.assign({ short_id: id, launch_until: PAST() }, sp)); };

  const STARTING = { spawn: "starting", fixer: "starting", record: "kept", release: "REASON=starting" };
  const FREE = { reserved: 0, spawn: "reserved", fixer: "reserved", record: "removed", release: "RELEASED=0" };
  const RUNNING = { reserved: 0, spawn: "running", fixer: "running", record: "removed", release: "RELEASED=0" };

  // record: "kept" | "removed" | "restored" (removed, and its prior is back). prior: what a kept record still holds.
  const STATES = [
    ["no ID, before the deadline", () => held({ issues: [ISSUE, SECOND], prior: priors() }), { reserved: 2, ...STARTING, prior: 2 }],
    ["no ID, past the deadline", () => held({ issues: [ISSUE, SECOND], prior: priors(), launch_until: PAST() }), { reserved: 2, spawn: "reserved", fixer: "already", record: "restored", release: "RELEASED=1" }],
    ["ID, not listed, end not confirmed", () => gone("working"), { reserved: 1, ...STARTING }],
    ["ID, not listed, ended", () => gone("stopped", { prior: priors() }), FREE],
    ["live, not initialized", () => bound("none", { prior: priors(), launch_until: PAST() }), { reserved: 1, ...STARTING, prior: 0 }],
    ["live, initialized", () => bound("workflow", {}, { owns: [ISSUE] }), RUNNING],
    ["live, closed", () => bound("closed", {}, { owns: [ISSUE] }), FREE],
  ];

  const COLUMNS = {
    slots(at, make, want) {
      make();
      const c = w.census();
      assert.deepStrictEqual({ reserved: c.reserved, unstated: c.unstated }, { reserved: want.reserved, unstated: 0 }, `${at}: ${JSON.stringify(c)}`);
      assert.strictEqual(c.qcdMaxFixerSessions, Math.floor(c.max - c.workflow - 0.25 * c.pm - want.reserved), `${at}: the maximum does not follow the counts`);
    },
    spawn(at, make, want) {
      const r = make();
      assert.strictEqual(w.word(w.spawn({ issues: r.spawn.issues, kind: r.spawn.kind, name: r.spawn.name })), want.spawn, at);
    },
    fixer(at, make, want) { make(); assert.strictEqual(w.fixer(ISSUE), want.fixer, at); },
    record(at, make, want) {
      const r = make();
      w.touch();
      const left = w.find(r.id);
      assert.strictEqual(left ? "kept" : "removed", want.record === "kept" ? "kept" : "removed", `${at}: ${w.text()}`);
      if (want.prior !== undefined) assert.strictEqual(left.spawn.prior.length, want.prior, `${at}: prior of the kept record`);
      assert.deepStrictEqual(r.spawn.prior.map((p) => !!w.find(p.id)), r.spawn.prior.map(() => want.record === "restored"), `${at}: prior put back`);
    },
    release(at, make, want) {
      const r = make();
      assert.strictEqual(w.release(ISSUE), want.release, at);
      if (want.record === "kept") assert.ok(w.find(r.id), `${at}: the record is gone after a refused release`);
    },
  };
  const check = (state, column, make, want) => { w.reset(); w.caller(); COLUMNS[column](`${state} / ${column}`, make, want); };

  const VARIANTS = [
    ["no ID, before the deadline, no prior", () => held({}), { reserved: 1, ...STARTING }],
    ["no ID, before the deadline, PM weight", () => held({ kind: "pm" }), { reserved: 0.25, ...STARTING }],
    ["no ID, past the deadline, no prior", () => held({ launch_until: PAST() }), FREE],
    ["ID, not listed, before the deadline, background record stopped", () => gone("stopped", { launch_until: w.iso(Date.now() + 60000) }), { reserved: 1, ...STARTING }],
    ["ID, not listed, no background record", () => gone(null), { reserved: 1, ...STARTING }],
    ["ID, not listed, broken background record", () => gone({ text: "{not json" }), { reserved: 1, ...STARTING }],
    ["ID only in the .id file, not listed", () => { const r = held({ launch_until: PAST() }); w.bind(r.spawn.launch_id, w.sid().slice(0, 8)); return r; }, { reserved: 1, ...STARTING }],
    ["ID, not listed, background record failed", () => gone("failed"), FREE],
    ["ID, not listed, background record done", () => gone("done"), FREE],
    ["live, pending", () => bound("pending"), { reserved: 1, ...STARTING }],
    ["live, no state, PM weight", () => bound("none", { kind: "pm" }), { reserved: 0.25, ...STARTING }],
    ["live, no state, ID only in the .id file", () => { const sid = w.live("none"); const r = held({}); w.bind(r.spawn.launch_id, sid.slice(0, 8)); return r; }, { reserved: 1, ...STARTING }],
    ["live, no state, ID in upper case", () => { const sid = w.live("none", { sid: "abcdef12-0000-4000-8000-000000000000" }); return held({ short_id: sid.slice(0, 8).toUpperCase(), launch_until: PAST() }); }, { reserved: 1, ...STARTING }],
    ["live, no state, session ID changed by /clear", () => { const r = gone(null); w.backgroundRecord(r.spawn.short_id, { state: "working", resumeSessionId: w.live("none") }); return r; }, { reserved: 1, ...STARTING }],
    ["live, workflow, session ID changed by /clear", () => { const r = gone(null); w.backgroundRecord(r.spawn.short_id, { state: "working", resumeSessionId: w.live("workflow", { owns: [ISSUE] }) }); return r; }, RUNNING],
    ["live, waiting", () => bound("waiting", {}, { owns: [ISSUE] }), RUNNING],
    ["live, PM", () => bound("pm", { kind: "pm" }, { name: "Ops" }), RUNNING],
  ];

  return {
    table() {
      for (const [state, make, want] of STATES) {
        for (const column of Object.keys(COLUMNS)) test(`spawn state table: ${state} / ${column}`, () => check(state, column, make, want));
      }
    },
    variants() {
      for (const [state, make, want] of VARIANTS) {
        test(`spawn state table variant: ${state} (slots, spawn, record)`, () => { for (const column of ["slots", "spawn", "record"]) check(state, column, make, want); });
      }
    },
  };
};
