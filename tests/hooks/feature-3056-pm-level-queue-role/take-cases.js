"use strict";
// In-process cases of tests/hooks/feature-3056-pm-level-queue-role.js (#3056 p3 R2-1..R2-4). No case markers.
// queue-role.take against the level notices (C2), records without tags, a throwing roleOf, the scan cost of an event
// with nothing tagged, the failed branch of delivery.prepare, and the NEXT ACTION wording of next-step's quiet layer.
const { test } = require("node:test");
const assert = require("node:assert");
const Q = require("./world");

const { V, F, P, C, D, PML1_NOW, HEAD, take, drain, dutiesOf, queueDuties, freshLines, counted, legacy, handOver, oldGeneration } = Q;
const { world, rec, promote, ok, patchPm } = F;
const brief = (chunks) => JSON.stringify(chunks.map((c) => c.split("\n")[0])).slice(0, 400);

exports.levelNotices = () => {
  test("R2 C2: PML2 duties queued, then PML1_NOW: a PM that is PML1 now gets PML1_NOW and the PML1 duties, no PML2 duties", () => world(() => {
    const a = V.pm("PM-a", rec({ "o/x": 1 }));
    queueDuties(a.sid);
    ok(promote(V.pm("PM-c").sid, "--repo x"));
    assert.strictEqual(V.roleOf(a.sid).role, "pml1", "fixture: a lost PML2");
    assert.ok(C().queueOf(a.sid).chunks.includes(PML1_NOW), "fixture: PML1_NOW queued after the PML2 duties");
    const got = drain(a.sid);
    assert.strictEqual(got[0], PML1_NOW, `PML1_NOW leads: ${brief(got)}`);
    assert.deepStrictEqual(dutiesOf(got, "pml2"), [], `PML2 duties came: ${brief(got)}`);
    assert.strictEqual(dutiesOf(got, "pml1").length, 1, `the PML1 duties come: ${brief(got)}`);
  }));
  // The re-promote hands part 0 of the PML2 duties out in its own output and leaves the rest queued, so the PML2 duties
  // arrive split across the two channels; together they must carry every line.
  test("R2 C2: PML2 lost (PML1_NOW queued), then PML2 again before the drain: no PML1_NOW, the promote output and the drain carry every PML2 duties line", () => world(() => {
    const a = V.pm("PM-a", rec({ "o/x": 1 }));
    queueDuties(a.sid);
    ok(promote(V.pm("PM-c").sid, "--repo x"));
    assert.ok(C().queueOf(a.sid).chunks.includes(PML1_NOW), "fixture: PML1_NOW queued");
    const again = promote(a.sid, "--repo x");
    ok(again);
    assert.strictEqual(V.roleOf(a.sid).role, "pml2", "fixture: a is PML2 again");
    const got = drain(a.sid);
    // The pm-inbox pml2-lost line records the past event (R2 covers the level notice left in the queue), so it is not checked.
    const staleLines = again.context.split("\n").filter((l) => l.includes(PML1_NOW) && !(l.startsWith("[pm-inbox] ") && l.includes("pml2-lost:")));
    assert.deepStrictEqual(staleLines, [], "a stale PML1_NOW came in the promote output");
    assert.ok(!got.includes(PML1_NOW), `a stale PML1_NOW came in the drain: ${brief(got)}`);
    assert.ok(again.context.includes(HEAD("pml2")), `part 0 of the PML2 duties is in the promote output: ${again.context.slice(0, 400)}`);
    assert.ok(!again.context.includes(HEAD("pml1")), `PML1 duties came in the promote output: ${again.context.slice(0, 400)}`);
    assert.deepStrictEqual(dutiesOf(got, "pml1"), [], `PML1 duties came in the drain: ${brief(got)}`);
    // The rest of the set comes through the drain: part 0 in the promote output announces the same set id as the parts
    // the drain hands out.
    const set = (again.context.match(/\(set=([0-9a-f]+)\) come in separate outputs/) || [])[1];
    assert.ok(set, `the promote output announces the remaining parts of its set: ${again.context.slice(0, 400)}`);
    assert.ok(got.length >= 1 && got.every((c) => c.startsWith("[PM duties part ") && c.includes(`set=${set}`)), `the drain hands out the remaining parts of set=${set}: ${brief(got)}`);
    const delivered = new Set([again.context, ...got].join("\n").split("\n"));
    // The line announcing where the remaining parts come is worded per route (queued vs in the promote output), so it is
    // checked above through the set id instead of line by line.
    const expected = freshLines(a.sid).filter((l) => !/^PM duties (continue in the next hook output|parts \d)/.test(l));
    assert.ok(expected.length > 0, "fixture: the PML2 duties have body lines");
    const missing = expected.filter((l) => !delivered.has(l));
    assert.deepStrictEqual(missing, [], `PML2 duties lines delivered by neither the promote output nor the drain (${missing.length}/${expected.length})`);
  }));
  test("R2 C2: duties of the current level plus a level notice of another level: the notice is dropped, the duties come as queued", () => world(() => {
    const a = V.pm("PM-a", rec({ "o/x": 1 }));
    queueDuties(a.sid);
    const queued = C().queueOf(a.sid).chunks.slice();
    assert.strictEqual(C().enqueue(a.sid, [PML1_NOW], { mode: "append", tag: { kind: "level-notice", level: "pml1" } }).ok, true, "fixture: notice queued");
    assert.strictEqual(V.roleOf(a.sid).role, "pml2", "fixture: a is still PML2");
    assert.deepStrictEqual(drain(a.sid), queued, "the PML2 duties come unchanged (no re-queue) and the PML1 notice does not");
  }));
};

exports.failOpen = () => {
  test("R2 a record without tags is handed out as before, even for a session that left its PM role", () => world(() => {
    const a = V.pm("PM-a", rec({ "o/x": 1 }));
    handOver(a.sid);
    legacy(a.sid, ["LEGACY-1", "LEGACY-2"]);
    assert.deepStrictEqual(drain(a.sid), ["LEGACY-1", "LEGACY-2"]);
  }));
  test("R2 a record without tags that gets a tagged chunk appended: a PML2 drain hands out the old chunk and drops the other level's notice", () => world(() => {
    const a = V.pm("PM-a", rec({ "o/x": 1 }));
    legacy(a.sid, ["LEGACY-1"]);
    assert.strictEqual(C().enqueue(a.sid, [PML1_NOW], { mode: "append", tag: { kind: "level-notice", level: "pml1" } }).ok, true, "fixture: tagged chunk appended");
    assert.deepStrictEqual(C().tagsOf(C().queueOf(a.sid)), [null, { kind: "level-notice", level: "pml1" }], "fixture: the old chunk has no tag, the new one has");
    assert.strictEqual(V.roleOf(a.sid).role, "pml2", "fixture: a is PML2");
    assert.deepStrictEqual(drain(a.sid), ["LEGACY-1"]);
  }));
  test("R2 PML2 duties partly consumed, then demoted: take re-queues the PML1 duties, hands out no PML2 rest, and keeps tags and chunks the same length", () => world(() => {
    const a = V.pm("PM-a", rec({ "o/x": 1 }));
    const tag = { kind: "duties", level: "pml2" };
    assert.strictEqual(C().enqueue(a.sid, ["OLD-P0", "OLD-P1", "OLD-P2"], { mode: "replace", tag }).ok, true, "fixture: PML2 duties queued in 3 chunks");
    assert.strictEqual(take(a.sid), "OLD-P0", "fixture: one PML2 chunk consumed");
    ok(promote(V.pm("PM-c").sid, "--repo x"));
    assert.strictEqual(V.roleOf(a.sid).role, "pml1", "fixture: a is PML1 now");
    const first = take(a.sid);
    assert.ok(typeof first === "string" && first !== "", "the first take after the demotion hands out a chunk");
    const q = C().queueOf(a.sid);
    const rest = q ? q.chunks : [];
    if (q && q.tags !== undefined) assert.strictEqual(q.tags.length, q.chunks.length, `tags ${q.tags.length} vs chunks ${q.chunks.length}`);
    const got = [first].concat(rest.length ? drain(a.sid) : []);
    assert.ok(got.every((c) => !c.startsWith("OLD-P")), `a PML2 rest came: ${brief(got)}`);
    assert.deepStrictEqual(dutiesOf(got, "pml2"), [], `PML2 duties came: ${brief(got)}`);
    assert.ok(got.includes(PML1_NOW) || dutiesOf(got, "pml1").length >= 1, `the PML1 side came: ${brief(got)}`);
    assert.strictEqual(dutiesOf(got, "pml1").length, 1, `the PML1 duties come once: ${brief(got)}`);
  }));
  test("R2 a roleOf that throws hands the tagged chunks out (fail-open)", () => world(() => {
    const a = V.pm("PM-a", rec({ "o/x": 1 }));
    queueDuties(a.sid);
    handOver(a.sid);
    const R = V.roleMod();
    const saved = R.roleOf;
    R.roleOf = () => { throw new Error("injected roleOf failure"); };
    let got;
    try { got = drain(a.sid); } finally { R.roleOf = saved; }
    assert.strictEqual(dutiesOf(got, "pml2").length, 1, `the queued duties come: ${brief(got)}`);
  }));
};

exports.cost = () => {
  test("R2 an event with no queue or only untagged chunks costs no PM-state scan (roleOf is not asked)", () => world(() => {
    const a = V.pm("PM-a", rec({ "o/x": 1 }));
    assert.ok(counted(() => V.roleMod().roleOf(a.sid)).scans >= 1, "fixture: roleOf of a PML2 scans the state root");
    const empty = counted(() => take(a.sid));
    assert.deepStrictEqual([empty.value, empty.scans], [null, 0], "an empty queue");
    legacy(a.sid, ["LEGACY-1"]);
    const untagged = counted(() => take(a.sid));
    assert.deepStrictEqual([untagged.value, untagged.scans], ["LEGACY-1", 0], "an untagged chunk");
  }));
};

exports.failedBranch = () => {
  for (const [label, retire] of [["handed over", handOver], ["an old generation", oldGeneration]]) {
    test(`R2 ${label}: no duties to assemble gives no "could not be assembled" note`, () => world(() => {
      const a = V.pm("PM-a", rec({ "o/x": 1 }));
      retire(a.sid);
      assert.strictEqual(V.roleOf(a.sid).role, "retired", "fixture: a left its PM role");
      const p = D().prepare(a.sid, { timing: "session-start" });
      assert.notStrictEqual(p.kind, "failed", `prepare: ${JSON.stringify(p)}`);
      assert.ok(!String(D().onceText(a.sid)).includes("could not be assembled"), "onceText gave the failed note");
    }));
  }
};

const QUIET = "bin/workflow/lib/next-step/quiet-exits.js";
const ACTIVE = "This is a PM session: it has no workflow steps and no session-close. Take no workflow action; the issue list changes only when the user types /pm-add or /pm-remove.";
const ENDED = "This PM session has ended (archived). Take no workflow action; start new work in a new session.";
const hintOf = (sid) => {
  const r = P.load(QUIET).resolveQuietExit(sid, null);
  assert.deepStrictEqual(r && [r.action, r.reason], ["paused", "pm-session"], JSON.stringify(r));
  return r.hint;
};

exports.nextAction = () => {
  test("R2-4 NEXT ACTION: an active PM keeps the PM-session wording", () => world(() => {
    assert.strictEqual(hintOf(V.pm("PM-a", rec({ "o/x": 1 })).sid), ACTIVE);
  }));
  test("R2-4 NEXT ACTION: an archived PM keeps the ended wording", () => world(() => {
    const a = V.pm("PM-a");
    patchPm(a.sid, { archived_at: "2026-12-01T00:00:00.000Z" });
    assert.strictEqual(hintOf(a.sid), ENDED);
  }));
  test("R2-4 NEXT ACTION: a handed-over PM names its successor", () => world(() => {
    const a = V.pm("PM-a", rec({ "o/x": 1 }));
    const nu = handOver(a.sid);
    assert.strictEqual(hintOf(a.sid), `This PM session was handed over to session ${nu}; it is no longer a PM session. Take no workflow action; start new work in a new session.`);
  }));
  test("R2-4 NEXT ACTION: an old generation with no successor is told it is no longer the current PM session", () => world(() => {
    const a = V.pm("PM-a", rec({ "o/x": 1 }));
    oldGeneration(a.sid);
    const hint = hintOf(a.sid);
    assert.notStrictEqual(hint, ACTIVE);
    assert.match(hint, /no longer the current PM session/i);
    assert.match(hint, /Take no workflow action/);
  }));
};
