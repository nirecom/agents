"use strict";
// Fragment of tests/hooks/feature-3380-spawn-reservations.js: what one launch does to the reservations file from
// reserveSpawn to its end, and the switch of a QCD fixer reservation. No case markers here.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");

module.exports = function lifecycleCases(w) {
  const { ISSUE, SECOND, HOUR, PAST } = w;
  const reserved = (o) => { const r = w.spawn(o); assert.strictEqual(r.status, "reserved", JSON.stringify(r)); return r.id; };
  const expire = (id) => w.edit(id, (r) => { r.spawn.launch_until = PAST(); });
  // failingRename(fn) -> fn() while no writer can replace the reservations file; what fn throws is dropped.
  function failingRename(fn) {
    const real = fs.renameSync;
    let hits = 0;
    fs.renameSync = function stub(from, to, ...rest) { if (String(to).endsWith("reservations.json")) { hits += 1; throw Object.assign(new Error("EIO: fixture"), { code: "EIO" }); } return real.call(this, from, to, ...rest); };
    try { fn(); } catch { /* the caller of confirmSpawn decides what a failed write means */ } finally { fs.renameSync = real; }
    assert.ok(hits > 0, "fixture: no write to the reservations file was tried");
  }

  return {
    record() {
      test("reserveSpawn writes the version 1 record of a workflow launch", () => {
        w.reset();
        const nowMs = Date.now();
        const id = reserved({ issues: [ISSUE, SECOND], launchId: "11111111-2222-4333-8444-555555555555", nowMs });
        const r = w.find(id);
        assert.strictEqual(JSON.parse(w.text()).version, 1);
        assert.deepStrictEqual([r.purpose, r.issue, r.claimed_by, r.expires_at], ["session-spawn", `spawn:${ISSUE}`, null, w.FAR]);
        const { launch_id, short_id, kind, weight, issues, launch_until, claude_dir, prior } = r.spawn;
        assert.deepStrictEqual({ launch_id, short_id, kind, weight, issues, launch_until, claude_dir, prior }, { launch_id: "11111111-2222-4333-8444-555555555555", short_id: null, kind: "workflow", weight: 1, issues: [ISSUE, SECOND], launch_until: w.iso(nowMs + 120000), claude_dir: w.CFG, prior: [] });
      });
      test("reserveSpawn writes a PM launch under the lower-case name and keeps the name as typed", () => {
        w.reset();
        const r = w.find(reserved({ kind: "pm", name: "Ops" }));
        assert.deepStrictEqual([r.issue, r.spawn.name, r.spawn.kind, r.spawn.weight], ["spawn:pm:ops", "Ops", "pm", 0.25]);
      });
      test("confirmSpawn stores the ID, and the next refusal names it", () => {
        w.reset();
        const id = reserved();
        w.SP.confirmSpawn(id, "0a1b2c3d");
        assert.strictEqual(w.find(id).spawn.short_id, "0a1b2c3d");
        const again = w.spawn();
        assert.deepStrictEqual([again.reason, again.attachId], ["starting", "0a1b2c3d"]);
      });
    },

    ending() {
      test("an ID outlives the launch deadline and the 120 h TTL; a background record that says stopped frees it", () => {
        w.reset();
        const id = reserved();
        w.SP.confirmSpawn(id, "0a1b2c3d");
        w.backgroundRecord("0a1b2c3d", { state: "working" });
        const later = Date.now() + 121 * HOUR;
        assert.strictEqual(w.census(later).reserved, 1);
        assert.strictEqual(w.word(w.spawn({ nowMs: later })), "starting");
        assert.ok(w.find(id), "the record is gone");
        w.backgroundRecord("0a1b2c3d", { state: "stopped" });
        assert.strictEqual(w.word(w.spawn({ nowMs: later })), "reserved");
        assert.strictEqual(w.find(id), undefined, "the ended record is still there");
      });
      for (const [state, free] of [["stopped", true], ["failed", true], ["done", false], ["working", false], [null, false]]) {
        test(`a launch under another Claude dir, past the deadline, background record ${state || "missing"} -> ${free ? "freed" : "kept"}`, () => {
          w.reset();
          const r = w.spawnRec({ short_id: "0a1b2c3d", launch_until: PAST(), claude_dir: w.OTHER_CFG });
          w.write([r]);
          if (state) w.backgroundRecord("0a1b2c3d", { state }, w.OTHER_CFG);
          w.backgroundRecord("0a1b2c3d", { state: free ? "working" : "stopped" }); // the current Claude dir must not answer for it
          assert.strictEqual(w.census().reserved, free ? 0 : 1);
          assert.strictEqual(w.word(w.spawn()), free ? "reserved" : "starting");
          assert.strictEqual(!w.find(r.id), free);
        });
      }
      test("a failed confirmSpawn write: the .id file holds the record past 120 s and the next writer restores short_id", () => {
        w.reset();
        const launchId = "11111111-2222-4333-8444-555555555555";
        const id = reserved({ launchId });
        w.bind(launchId, "0a1b2c3d");
        failingRename(() => w.SP.confirmSpawn(id, "0a1b2c3d"));
        assert.strictEqual(w.find(id).spawn.short_id, null, "fixture: the write went through");
        expire(id);
        w.touch();
        assert.ok(w.find(id), "the record is gone");
        assert.strictEqual(w.find(id).spawn.short_id, "0a1b2c3d");
      });
      test("a failed confirmSpawn write with no .id file: the record goes at 120 s, not before", () => {
        w.reset();
        const id = reserved();
        failingRename(() => w.SP.confirmSpawn(id, "0a1b2c3d"));
        const at = Date.parse(w.find(id).spawn.launch_until);
        assert.strictEqual(w.word(w.spawn({ nowMs: at - 1000 })), "starting");
        assert.strictEqual(w.word(w.spawn({ nowMs: at + 1000 })), "reserved");
        assert.strictEqual(w.find(id), undefined);
      });
    },

    switching() {
      test("an unclaimed fixer reservation of the issue becomes the launch at a full host, and cancelSpawn puts it back", () => {
        w.reset(1);
        const f = w.fixerRec(ISSUE);
        w.write([f]);
        const id = reserved();
        assert.strictEqual(w.find(f.id), undefined, "the fixer reservation is still counted on its own");
        assert.deepStrictEqual(w.find(id).spawn.prior, [f]);
        assert.strictEqual(w.census().reserved, 1);
        w.SP.cancelSpawn(id);
        assert.deepStrictEqual(w.read(), [f]);
      });
      test("cancelSpawn with no prior leaves only the other records", () => {
        w.reset();
        const other = w.fixerRec("o/other#5");
        w.write([other]);
        w.SP.cancelSpawn(reserved());
        assert.deepStrictEqual(w.read(), [other]);
      });
      test("a refused launch leaves the fixer reservation as it was", () => {
        w.reset(1);
        w.live("workflow");
        const f = w.fixerRec(ISSUE);
        w.write([f]);
        assert.strictEqual(w.word(w.spawn()), "no-capacity");
        assert.deepStrictEqual(w.read(), [f]);
      });
      // The launch weighs 1 but takes over two slots, so the two slots are what must fit.
      for (const [max, want] of [[3, "reserved"], [2, "no-capacity"]]) {
        test(`a launch over two fixer reservations beside a live workflow, 3 slots of ${max} -> ${want}`, () => {
          w.reset(max);
          w.live("workflow");
          const both = [w.fixerRec(ISSUE), w.fixerRec(SECOND)];
          w.write(both);
          assert.strictEqual(w.word(w.spawn({ issues: [ISSUE, SECOND] })), want);
          const all = w.read();
          assert.deepStrictEqual(want === "reserved" ? all.map((r) => r.spawn.prior) : all, want === "reserved" ? [both] : both);
        });
      }
      for (const [kind, want] of [["none", "starting"], ["pending", "starting"], ["workflow", "running"]]) {
        test(`a fixer reservation claimed by a live session (${kind}) is not switched -> ${want}`, () => {
          w.reset();
          const f = w.fixerRec(ISSUE, { claimed_by: w.live(kind) });
          w.write([f]);
          assert.strictEqual(w.word(w.spawn()), want);
          assert.deepStrictEqual(w.read(), [f]);
        });
      }
      // [name, prepare(prior) -> whether the prior comes back].
      for (const [name, back, prepare] of [
        ["still valid", true, () => {}],
        ["past its own expires_at", false, (f) => { f.expires_at = w.iso(Date.now() - HOUR); }],
        ["another fixer reservation of the issue exists", false, () => w.write([...w.read(), w.fixerRec(ISSUE)])],
        ["a live workflow session has the issue", false, () => w.live("workflow", { owns: [ISSUE] })],
      ]) {
        test(`the prior of a launch that got no ID by the deadline: ${name} -> ${back ? "back" : "dropped"}`, () => {
          w.reset();
          const f = w.fixerRec(ISSUE);
          const r = w.spawnRec({ launch_until: PAST() });
          w.write([r]);
          prepare(f);
          w.edit(r.id, (x) => { x.spawn.prior = [f]; });
          w.touch();
          assert.strictEqual(w.find(r.id), undefined, "the record is still there");
          assert.deepStrictEqual(w.find(f.id), back ? f : undefined);
        });
      }
    },

    claim() {
      test("claimFor leaves a launch reservation unclaimed and drops only its prior once the session is the launched one", () => {
        w.reset();
        const f = w.fixerRec(SECOND);
        const sid = w.live("workflow", { owns: [ISSUE] });
        const r = w.spawnRec({ short_id: sid.slice(0, 8), prior: [w.fixerRec(ISSUE)] });
        const other = w.spawnRec({ issues: ["o/spawn#13"], prior: [w.fixerRec("o/spawn#13")] });
        w.write([r, other, f]);
        w.S.claimFor(sid, [w.refOf(ISSUE), w.refOf(SECOND)]);
        const want = Object.assign({}, r, { spawn: Object.assign({}, r.spawn, { prior: [] }) });
        assert.deepStrictEqual(w.read(), [want, other, Object.assign({}, f, { claimed_by: sid })]);
      });
      test("a claimed fixer reservation past its expires_at stays while the claimer lives; a dead claimer's goes", () => {
        w.reset();
        const old = { expires_at: w.iso(Date.now() - HOUR) };
        const alive = w.fixerRec(ISSUE, { ...old, claimed_by: w.live("workflow") });
        const dead = w.fixerRec(SECOND, { ...old, claimed_by: w.sid() });
        w.write([alive, dead]);
        w.touch();
        assert.deepStrictEqual([!!w.find(alive.id), !!w.find(dead.id)], [true, false]);
      });
    },
  };
};
