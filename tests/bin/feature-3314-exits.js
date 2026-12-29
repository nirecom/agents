"use strict";
// tests/bin/feature-3314-exits.js
// Tests: bin/check-glossary-provenance, bin/glossary-promote, bin/check-glossary-drift, bin/concern-ledger, hooks/confirm-checkpoint.js
// Tags: TL2, bin, glossary, glossary-check, workflow, confirm-gate, reentry, merge-state, test-lang-exception:e2e, scope:issue-specific
// #3314: every way out of a glossary stop at a later step, in every situation of the exit matrix. Each kind
// of exit is one file of feature-3314-exits/, run in child processes under a 120 s timeout, all at once.
// The re-approval runs the real CLIs and hooks. Regression cases: provenance *, promote unapplied row,
// drift fix the text, echo refused *.
// TL3 gap: a real Claude session following the guidance by itself is not checked.
const assert = require("node:assert");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");

const TIMEOUT_MS = 120000;
const SITUATIONS = ["in-progress", "origin-held", "intent-held", "merge-head-unreadable", "octopus"];
// The rows of the exit matrix of the detail plan, by the child that runs them.
const MATRIX = {
  provenance: ["provenance add", "provenance redefine", "provenance delete", "provenance changed after approval"],
  promote: ["promote unapplied row", "promote applied add", "promote applied redefine", "promote applied delete"],
  drift: ["drift fix the text", "drift write into intent"],
  concern: ["concern fix the text", "concern write into intent"],
};

// How many child processes share the cells of one kind; every cell runs in exactly one of them.
const SHARDS = { provenance: 4, promote: 4, drift: 2, concern: 2, refusals: 1 };

function startShard(kind, i) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(__dirname, "feature-3314-exits", `${kind}.js`), String(i), String(SHARDS[kind])], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let out = "";
    let err = "";
    let late = false;
    const killer = setTimeout(() => { late = true; c.kill(); }, TIMEOUT_MS);
    c.stdout.on("data", (d) => { out += d; });
    c.stderr.on("data", (d) => { err += d; });
    c.on("close", (code) => {
      clearTimeout(killer);
      const cells = out.split(/\r?\n/).filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));
      resolve({ cells, tail: `${late ? `timeout after ${TIMEOUT_MS} ms` : `exit=${code}`} ${err.slice(-600)}` });
    });
  });
}
async function start(kind) {
  const shards = await Promise.all(Array.from({ length: SHARDS[kind] }, (_, i) => startShard(kind, i)));
  return { cells: shards.flatMap((s) => s.cells), tail: shards.map((s) => s.tail).join(" | ") };
}
const RUNS = Object.fromEntries(Object.keys(SHARDS).map((kind) => [kind, start(kind)]));

const judge = (kind, exit, situations) => async (t) => {
  const run = await RUNS[kind];
  for (const situation of situations || SITUATIONS) {
    await t.test(situation, () => {
      const cell = run.cells.find((c) => c.exit === exit && c.situation === situation);
      assert.ok(cell, `${exit} @ ${situation} did not run; ${run.tail}`);
      assert.ok(cell.ok, `${exit} @ ${situation}: ${cell.why}`);
    });
  }
};

caseBegin("provenance add", "bin/check-glossary-provenance");
test("provenance add", judge("provenance", "provenance add"));
caseEnd();

caseBegin("provenance redefine", "bin/check-glossary-provenance");
test("provenance redefine", judge("provenance", "provenance redefine"));
caseEnd();

caseBegin("provenance delete", "bin/check-glossary-provenance");
test("provenance delete", judge("provenance", "provenance delete"));
caseEnd();

caseBegin("provenance changed after approval", "bin/check-glossary-provenance");
test("provenance changed after approval", judge("provenance", "provenance changed after approval"));
caseEnd();

caseBegin("promote unapplied row", "bin/glossary-promote");
test("promote unapplied row", judge("promote", "promote unapplied row"));
caseEnd();

caseBegin("promote applied add", "bin/glossary-promote");
test("promote applied add", judge("promote", "promote applied add"));
caseEnd();

caseBegin("promote applied redefine", "bin/glossary-promote");
test("promote applied redefine", judge("promote", "promote applied redefine"));
caseEnd();

caseBegin("promote applied delete", "bin/glossary-promote");
test("promote applied delete", judge("promote", "promote applied delete"));
caseEnd();

caseBegin("drift fix the text", "bin/check-glossary-drift");
test("drift fix the text", judge("drift", "drift fix the text"));
caseEnd();

caseBegin("drift write into intent", "bin/check-glossary-drift");
test("drift write into intent", judge("drift", "drift write into intent"));
caseEnd();

caseBegin("concern fix the text", "bin/concern-ledger");
test("concern fix the text", judge("concern", "concern fix the text"));
caseEnd();

caseBegin("concern write into intent", "bin/concern-ledger");
test("concern write into intent", judge("concern", "concern write into intent"));
caseEnd();

caseBegin("echo refused with only the audit of the older intent", "hooks/confirm-checkpoint.js");
test("echo refused with only the audit of the older intent", judge("refusals", "refusal older audit", ["in-progress"]));
caseEnd();

caseBegin("echo refused before the revised intent is presented", "hooks/confirm-checkpoint.js");
test("echo refused before the revised intent is presented", judge("refusals", "refusal not presented", ["in-progress"]));
caseEnd();

caseBegin("the matrix has no hole", "bin/check-glossary-provenance");
test("the matrix has no hole", async () => {
  const want = Object.values(MATRIX).flat().flatMap((exit) => SITUATIONS.map((s) => `${exit} @ ${s}`)).sort();
  assert.strictEqual(want.length, 12 * 5, "the matrix is 12 exits by 5 situation columns");
  const ran = (await Promise.all(Object.keys(MATRIX).map((kind) => RUNS[kind]))).flatMap((r) => r.cells);
  assert.deepStrictEqual(ran.map((c) => `${c.exit} @ ${c.situation}`).sort(), want, "a cell of the matrix did not run");
  assert.deepStrictEqual(ran.filter((c) => c.why.includes("FIXTURE:")).map((c) => c.why), [], "a cell stopped on its own fixture");
});
caseEnd();
