"use strict";
// Fragment of tests/hooks/feature-3380-spawn-reservations.js: who may launch (capacity, the same issue or PM name, an
// answer that cannot be had), two processes at once, and the code of an older checkout on the same file.
// No case markers here.

const { test } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const Old = require("./old-code");

module.exports = function decisionCases(w) {
  const { ISSUE, HOUR, PAST, P } = w;
  const many = (kind, n) => { for (let i = 0; i < n; i++) w.live(kind, { name: `Pm${i}` }); };

  return {
    capacity() {
      // [name, max, prepare, launch, expected]
      for (const [name, max, prepare, launch, want] of [
        ["no session at all", 1, () => {}, {}, "reserved"],
        ["3 PMs + a PM = exactly 1", 1, () => many("pm", 3), { kind: "pm", name: "Ops" }, "reserved"],
        ["4 PMs + a PM = 1.25 of 1", 1, () => many("pm", 4), { kind: "pm", name: "Ops" }, "no-capacity"],
        ["4 PMs + a workflow = exactly 2", 2, () => many("pm", 4), {}, "reserved"],
        ["5 PMs + a workflow = 2.25 of 2", 2, () => many("pm", 5), {}, "no-capacity"],
        ["3 PM launches + a PM = exactly 1", 1, () => w.write(["A", "B", "C"].map((x) => w.spawnRec({ kind: "pm", name: x }))), { kind: "pm", name: "Ops" }, "reserved"],
        ["a session with no state fills the host", 1, () => many("none", 1), { kind: "pm", name: "Ops" }, "no-capacity"],
        ["a waiting session is not counted", 1, () => many("waiting", 1), {}, "reserved"],
        ["a workflow + a fixer reservation of another issue", 2, () => { many("workflow", 1); w.write([w.fixerRec("o/other#5")]); }, {}, "no-capacity"],
      ]) {
        test(`capacity: ${name} -> ${want}`, () => {
          w.reset(max);
          prepare();
          const before = w.read().length;
          assert.strictEqual(w.word(w.spawn(launch)), want);
          assert.strictEqual(w.read().length, before + (want === "reserved" ? 1 : 0), "records in the file");
        });
      }
    },

    same() {
      test("3380 and owner/repo#3380 reach the same reservation; another number does not", () => {
        w.reset();
        const { issueKeys } = P.load("bin/lib/session-spawn/issue-keys.js");
        const keys = (ref) => { const r = issueKeys([ref], w.REPO); return Array.isArray(r) ? r : r.keys; };
        assert.strictEqual(w.word(w.spawn({ issues: keys({ number: 3380 }) })), "reserved");
        assert.strictEqual(w.word(w.spawn({ issues: keys({ number: 3380, repo: "O/Spawn" }) })), "starting");
        assert.strictEqual(w.word(w.spawn({ issues: keys({ number: 3381 }) })), "reserved");
      });
      test("a second launch that shares only its later issue is refused", () => {
        w.reset();
        assert.strictEqual(w.word(w.spawn({ issues: ["o/spawn#20", ISSUE] })), "reserved");
        assert.strictEqual(w.word(w.spawn({ issues: ["o/spawn#21", ISSUE] })), "starting");
      });
      test("Ops then ops -> the second PM is refused; another name goes through; a live PM ops -> running", () => {
        w.reset();
        assert.strictEqual(w.word(w.spawn({ kind: "pm", name: "Ops" })), "reserved");
        assert.strictEqual(w.word(w.spawn({ kind: "pm", name: "ops" })), "starting");
        assert.strictEqual(w.word(w.spawn({ kind: "pm", name: "Dev" })), "reserved");
        w.reset();
        w.live("pm", { name: "ops" });
        assert.strictEqual(w.word(w.spawn({ kind: "pm", name: "Ops" })), "running");
      });
      // [name, kind, session options, expected]; "unknown" must name the session.
      for (const [name, kind, o, want] of [
        ["owns the issue", "workflow", { owns: ["O/Spawn#11"] }, "running"],
        ["waits and owns the issue", "waiting", { owns: [ISSUE] }, "running"],
        ["has #11 in its intent, in this repo", "workflow", { intent: "- #11: title" }, "running"],
        ["has #11 in its intent, in another repo", "workflow", { intent: "- #11", cwd: "other" }, "reserved"],
        ["has o/spawn#11 in its intent, no origin", "workflow", { intent: "- o/spawn#11", cwd: "bare" }, "running"],
        ["has #11 in its intent, no origin", "workflow", { intent: "- #11", cwd: "bare" }, "unknown"],
        ["has #12 in its intent, no origin", "workflow", { intent: "- #12", cwd: "bare" }, "reserved"],
        ["has a broken state", "corrupt", {}, "unknown"],
        ["is closed and owned the issue", "closed", { owns: [ISSUE] }, "reserved"],
      ]) {
        test(`a live session that ${name} -> ${want}, for the launch and for reserve-fixer`, () => {
          const cwd = { other: () => w.repo("https://github.com/o/elsewhere.git"), bare: () => w.BARE }[o.cwd];
          w.reset();
          const sid = w.live(kind, { ...o, cwd: cwd && cwd() });
          const r = w.spawn();
          assert.strictEqual(w.word(r), want, JSON.stringify(r));
          if (want === "unknown") assert.strictEqual(r.sessionId, sid);
          assert.strictEqual(w.read().length, want === "reserved" ? 1 : 0, "records in the file");
          w.write([]);
          w.caller();
          assert.strictEqual(w.fixer(ISSUE), want, "reserve-fixer");
        });
      }
    },

    unknown() {
      const undecided = () => { try { return w.word(w.spawn()); } catch (e) { return e.code === "EINVALID" ? "unknown" : `threw ${e.message}`; } };
      test("no sessions dir, or one unreadable entry in it -> unknown, nothing written", () => {
        w.reset();
        fs.rmSync(path.join(w.CFG, "sessions"), { recursive: true });
        assert.strictEqual(undecided(), "unknown", "no sessions dir");
        w.reset();
        w.live("workflow");
        fs.writeFileSync(path.join(w.CFG, "sessions", "broken.json"), "{not json");
        assert.strictEqual(undecided(), "unknown", "an unreadable entry");
        assert.deepStrictEqual(w.read(), []);
      });
      for (const [name, text] of [["not JSON", "{not json"], ["another version", '{"version":2,"reservations":[]}']]) {
        test(`a broken reservations file (${name}) -> unknown, and the file stays as it is`, () => {
          w.reset();
          w.write(text);
          assert.strictEqual(undecided(), "unknown");
          assert.strictEqual(w.text(), text);
        });
      }
      for (const [name, part] of [["weight 0", { weight: 0 }], ["no launch deadline", { launch_until: null }], ["a broken prior", { prior: [{}] }]]) {
        test(`a launch record with a broken spawn part (${name}) -> unknown, and the file stays as it is`, () => {
          w.reset();
          const r = w.spawnRec({});
          w.write([Object.assign({}, r, { spawn: Object.assign({}, r.spawn, part) })]);
          const text = w.text();
          assert.strictEqual(undecided(), "unknown");
          assert.strictEqual(w.text(), text);
        });
      }
      test("the census only computes: a file full of records to settle is left byte for byte", () => {
        w.reset();
        const late = w.spawnRec({ launch_until: PAST(), prior: [w.fixerRec(ISSUE), w.fixerRec("o/spawn#12")] });
        const bound = w.spawnRec({ issues: ["o/spawn#13"] });
        w.bind(bound.spawn.launch_id, w.live("none").slice(0, 8));
        w.write([late, bound, w.fixerRec("o/other#5", { expires_at: PAST() })]);
        const before = w.text();
        assert.strictEqual(w.census().reserved, 3);
        assert.strictEqual(w.C.takeCensus().reserved, 3);
        assert.strictEqual(w.text(), before);
      });
    },

    processes() {
      // race(launches) -> the word of each launch, all started by one barrier file.
      async function race(launches) {
        const go = path.join(w.TMP, `go-${Date.now()}`);
        const kids = launches.map((l, i) => {
          const ready = `${go}.ready-${i}`;
          const kid = cp.spawn(process.execPath, [path.join(__dirname, "spawn-worker.js"), JSON.stringify({ ...l, go, ready })], { cwd: w.TMP, stdio: ["ignore", "pipe", "pipe"], timeout: 60000 });
          const out = [];
          for (const s of [kid.stdout, kid.stderr]) s.on("data", (d) => out.push(d));
          return { ready, done: new Promise((res) => kid.on("close", () => res(String(Buffer.concat(out)).trim()))), closed: () => kid.exitCode !== null };
        });
        while (!kids.every((k) => fs.existsSync(k.ready) || k.closed())) await new Promise((r) => setTimeout(r, 10));
        fs.writeFileSync(go, "");
        return Promise.all(kids.map((k) => k.done));
      }
      test("two processes at once for the last slot -> exactly one goes through", async () => {
        w.reset(1);
        const got = await race([{ issues: ["o/spawn#21"] }, { issues: ["o/spawn#22"] }]);
        assert.deepStrictEqual(got.sort(), ["no-capacity", "reserved"]);
        assert.strictEqual(w.read().length, 1);
      });
      test("two processes at once for one issue -> the second is starting", async () => {
        w.reset();
        const got = await race([{ issues: [ISSUE] }, { issues: [ISSUE] }]);
        assert.deepStrictEqual(got.sort(), ["reserved", "starting"]);
        assert.strictEqual(w.read().length, 1);
      });
      test("a launcher killed after its reservation: the issue is held until the deadline, then the fixer's is back", async () => {
        w.reset();
        const f = w.fixerRec(ISSUE);
        w.write([f]);
        await race([{ issues: [ISSUE], die: true }]);
        const [r] = w.read();
        assert.strictEqual(r.purpose, "session-spawn", w.text());
        assert.strictEqual(w.word(w.spawn()), "starting");
        w.edit(r.id, (x) => { x.spawn.launch_until = PAST(); });
        w.touch();
        assert.strictEqual(w.find(r.id), undefined);
        assert.deepStrictEqual(w.find(f.id), f);
      });
    },

    oldCode() {
      test("an older checkout neither claims, drops nor loses a launch reservation, and counts it as one", () => {
        w.reset();
        const sid = w.live("none");
        const id = w.spawn().id;
        w.SP.confirmSpawn(id, sid.slice(0, 8));
        const mine = w.find(id);
        const doc = JSON.parse(w.text());
        assert.ok(Old.isRecord(mine), "the old reader calls the whole file invalid");
        assert.deepStrictEqual(Old.claim(doc.reservations, sid, [ISSUE], Date.now()), doc.reservations);
        assert.deepStrictEqual(Old.releaseFixer(doc.reservations, ISSUE), doc.reservations);
        const later = Date.now() + 121 * HOUR;
        const counted = Old.standing(doc.reservations, new Map([[sid, { kind: "workflow", raw: { pm_owner_records: { [ISSUE]: {} } } }]]), later);
        assert.deepStrictEqual(counted, { reserved: 1, consumedIds: [] });
        assert.deepStrictEqual(Old.prune(doc.reservations, later, counted.consumedIds), [mine]);
      });
    },

    backgroundRecords() {
      const id = "0a1b2c3d";
      const first = `${id}-0000-4000-8000-000000000000`;
      const second = "9f8e7d6c-0000-4000-8000-000000000000";
      test("readBackgroundRecord gives the state and both session IDs of a background session that was cleared", () => {
        w.reset();
        w.backgroundRecord(id, { state: "working", sessionId: first, resumeSessionId: second });
        const b = w.B.readBackgroundRecord(w.CFG, id);
        assert.strictEqual(b.state, "working");
        assert.deepStrictEqual([...b.ids].sort(), [first, second].sort());
      });
      for (const [name, body] of [["no file", null], ["not JSON", "{not json"], ["not an object", "[]"], ["null", "null"]]) {
        test(`readBackgroundRecord: ${name} -> null`, () => { w.reset(); if (body !== null) w.backgroundRecord(id, body); assert.strictEqual(w.B.readBackgroundRecord(w.CFG, id), null); });
      }
      test("readBackgroundRecord does not leave the folder of the records for an ID that is not 8 hex digits", () => {
        w.reset();
        w.backgroundRecord("../outside", { state: "stopped" });
        assert.ok(fs.existsSync(path.join(w.CFG, "outside", "state.json")), "fixture");
        assert.strictEqual(w.B.readBackgroundRecord(w.CFG, "../outside"), null);
      });
    },
  };
};
