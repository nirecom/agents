"use strict";
// tests/bin/feature-3314-exits/run-cells.js
// #3314: runs every exit of one kind in every situation, several sessions at a time, and prints one JSON
// line per cell ({exit, situation, ok, why}) for the entrypoint. returnsToOrigin is the common end.
const assert = require("node:assert");
const X = require("./scene");
const { approveReentry, judgePlanImpact } = require("./reapprove");

const PARALLEL = 3;
const SKILL = { review_docs: "review-docs", review_security: "review-code-security" };

// returnsToOrigin(s): the drift records of outline and detail are taken again, a re-approved plan is judged,
// then next-step names the step the session stopped at, with nothing re-opened. Held at the limit, it names
// the re-entry approval of that step first.
async function returnsToOrigin(s) {
  for (const step of ["outline", "detail"]) {
    const r = await X.drift(s, step);
    assert.strictEqual(r.code, 0, `the drift record of ${step} after the exit; ${X.show(r)}`);
  }
  const held = s.situation === "origin-held";
  // The reentry hold answers before the judgment, so a held session is asked for the judgment only later.
  if (s.reapproved && !held) await judgePlanImpact(s);
  let n = await X.nextStep(s);
  if (held) {
    assert.match(n.out, /^ACTION=blocked$/m, `next-step at the limit of ${s.origin}; ${X.show(n)}`);
    assert.ok(n.out.includes(`WORKFLOW_REENTRY_APPROVED_${s.origin}`), `next-step does not name the re-entry approval; ${X.show(n)}`);
    if (s.reapproved) {
      await approveReentry(s, n.out, s.origin);
      await judgePlanImpact(s);
      n = await X.nextStep(s);
    }
  }
  if (!held || s.reapproved) {
    assert.match(n.out, new RegExp(`^NEXT_SKILL=${SKILL[s.origin]}$`, "m"), `next-step does not return to ${s.origin}; ${X.show(n)}`);
  }
  assert.strictEqual(X.resets(s), s.base.resets, "a reset was recorded on the way");
  assert.strictEqual(X.reentries(s), s.base.reentries, "the step reentry count grew without a BLOCK");
}

// runCells(cells): cells is [{exit, situation, fn}]; the arguments "<i> <n>" keep every n-th cell from i,
// because the synchronous git calls of one process queue up behind each other.
async function runCells(cells) {
  const [i, n] = process.argv.slice(2).map(Number);
  const queue = cells.filter((_c, at) => !n || at % n === i);
  let failed = 0;
  const worker = async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      const t0 = Date.now();
      let why = "";
      try { await c.fn(c.situation); } catch (e) { why = String((e && e.message) || e); failed += 1; }
      console.log(JSON.stringify({ exit: c.exit, situation: c.situation, ok: why === "", why, ms: Date.now() - t0 }));
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  X.finish();
  process.exitCode = failed === 0 ? 0 : 1;
}

// runExits(exits): exits is {name: async (situation)}; every one runs in every situation.
const runExits = (exits) => runCells(Object.entries(exits).flatMap(([exit, fn]) => X.SITUATIONS.map((situation) => ({ exit, situation, fn }))));

module.exports = { runCells, runExits, returnsToOrigin };
