"use strict";
// Route cases of tests/hooks/feature-3056-pm-level-queue-role.js (#3056 p3 R2-5). No case markers.
// Each of the 5 routes that move a PM role away from a session runs with old's PM duties already queued; the drain
// (queue-role.take, the reinject's pm-cont payload) then hands out only what old's role now calls for.
const { test } = require("node:test");
const assert = require("node:assert");
const Q = require("./world");
const { ROUTES } = require("../feature-3056-pm-role-name/routes");

const { V, F, C, PML1_NOW, HEAD, drain, dutiesOf, queueDuties, freshLines, reinject, handOver } = Q;
const { world, rec } = F;

exports.routes = () => {
  for (const [label, go] of Object.entries(ROUTES)) {
    test(`R2 ${label}: the drain of old hands out only what old's role now calls for`, () => world(() => {
      const x = go("fixed", (old) => {
        queueDuties(old.sid);
        assert.strictEqual(dutiesOf(C().queueOf(old.sid).chunks, "pml2").length, 1, "fixture: PML2 duties queued");
      });
      assert.ok(!x.r.block, `${label} accepted: ${V.show(x.r)}`);
      const got = drain(x.old.sid);
      if (x.retires) {
        assert.deepStrictEqual(got, [], `${label}: a session that left its PM role gets nothing: ${JSON.stringify(got).slice(0, 300)}`);
        assert.strictEqual(C().queueOf(x.old.sid), null, `${label}: the queue is dropped`);
        return;
      }
      assert.strictEqual(V.roleOf(x.old.sid).role, "pml1", "fixture: old is PML1 now");
      assert.deepStrictEqual(dutiesOf(got, "pml2"), [], `${label}: the PML2 duties of the old level came: ${JSON.stringify(got).slice(0, 300)}`);
      const duties = got.filter((c) => c !== PML1_NOW);
      assert.ok(duties.length > 0 && duties[0].startsWith(HEAD("pml1")), `${label}: the PML1 duties come first: ${JSON.stringify(got).slice(0, 300)}`);
      if (label === "promote loser") assert.strictEqual(got.indexOf(PML1_NOW), 0, `the loser is told PML1_NOW first: ${JSON.stringify(got).slice(0, 300)}`);
      const lines = new Set(duties.join("\n").split("\n"));
      const missing = freshLines(x.old.sid).filter((l) => !lines.has(l));
      assert.deepStrictEqual(missing, [], `${label}: every line of the PML1 duties is delivered`);
    }));
  }
};

exports.hook = () => {
  test("R2 the reinject hook drains through queue-role: a handed-over PM's queued duties never ride PostToolUse", () => world(() => {
    const a = V.pm("PM-a", rec({ "o/x": 1 }));
    reinject(a.sid);
    queueDuties(a.sid);
    handOver(a.sid);
    const out = reinject(a.sid);
    assert.ok(!out.includes("[pm-instructions role=pm"), `duties rode the event: ${out.slice(0, 300)}`);
    assert.strictEqual(C().queueOf(a.sid), null, "the queue is dropped");
  }));
  // Control (passes before R2 too): an active PM's queued duties still ride the next PostToolUse.
  test("R2 control: an active PM's queued duties ride the next PostToolUse", () => world(() => {
    const a = V.pm("PM-a", rec({ "o/x": 1 }));
    reinject(a.sid);
    queueDuties(a.sid);
    const out = reinject(a.sid);
    assert.ok(out.includes(HEAD("pml2")), `the duties did not ride the event: ${out.slice(0, 300)}`);
  }));
};
