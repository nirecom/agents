#!/usr/bin/env node
"use strict";
// Tests: skills/review-tests/SKILL.md, skills/review-tests/scripts/gate.js, skills/_shared/test-design/append-vs-new.md
// Tags: TL2, unit, review-tests, append-destination, scope:issue-specific, pwsh-not-required
// #2075 append-destination pins that read review-tests' gate.js (#3275 moved RT-1a there):
// S5, S6, S11, S21 and the gate halves of S12 / S23. The rest of the series stays in
// tests/bin/feature-2075-append-destination-skill-static.sh, which is over the test-time HARD limit.
// TL3 gap (what this test does NOT catch):
// - whether a live review-tests run reaches the gate step and acts on its output
// Mitigation: WORKFLOW_USER_VERIFIED preflight, category skill-orchestration.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const ROOT = path.resolve(__dirname, "..", "..");
const RT_SKILL = path.join(ROOT, "skills", "review-tests", "SKILL.md");
const GATE_JS = path.join(ROOT, "skills", "review-tests", "scripts", "gate.js");
const GATE_DIR = GATE_JS.replace(/\.js$/, "");

const restore = isolate();
after(() => restore());

const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "");

// gateText() — gate.js plus its private gate/ modules; empty while the script is absent.
function gateText() {
  const mods = fs.existsSync(GATE_DIR)
    ? fs.readdirSync(GATE_DIR).filter((f) => f.endsWith(".js")).sort().map((f) => path.join(GATE_DIR, f))
    : [];
  return [GATE_JS].concat(mods).map(read).join("\n");
}

// gateStepBlock() — the SKILL.md step(s) that run gate.js, label line to the next step.
function gateStepBlock() {
  const blocks = [];
  let cur = [];
  for (const line of read(RT_SKILL).split("\n")) {
    if (/^RT-[0-9]+[a-z]?\./.test(line)) {
      blocks.push(cur.join("\n"));
      cur = [];
    }
    cur.push(line);
  }
  blocks.push(cur.join("\n"));
  return blocks.filter((b) => /scripts\/gate\.js/.test(b)).join("\n");
}

// classify(key, tags) -> "high=<kinds> judge=<kinds>" from gate.js classifyAppendRows over
// one find-tests-for-source.sh row.
const row = (c) =>
  [c.q, c.v, c.r, c.t || "-", c.t ? "40" : "-", c.c || "-", c.via || "-", c.x || "-", "node", "-", c.time || "-"].join("\t");
const N = "tests/skills/new-case.js";
const O = "tests/skills/old-case.js";
const E = O + "\\,40\\,0";
const ROWS = {
  viable: row({ q: N, v: "append", r: "exact", t: O, c: E, via: E, time: O + ":-:median:5" }),
  viableVerdictNew: row({ q: N, v: "new", r: "exact", t: O, c: E, via: E, time: O + ":-:median:5" }),
  appendNoViable: row({ q: N, v: "append", r: "exact", t: O, c: E }),
  timeHard: row({ q: N, v: "new", r: "time-hard-limit", c: E, x: E, time: O + ":HARD:median:5" }),
  noCandidate: row({ q: N, v: "new", r: "no-candidate" }),
};
function classify(key, tags) {
  const r = require(GATE_JS).classifyAppendRows(ROWS[key], { tagsOf: () => tags });
  const k = (l) => l.map((e) => e.kind).sort().join(",") || "-";
  return `high=${k(r.high)} judge=${k(r.judge)}`;
}

const GATE_TEXT = gateText();
const GATE_STEP = gateStepBlock();

caseBegin("gate-step-drives-both-commands", "skills/review-tests/SKILL.md");
test("S5 review-tests SKILL.md has a step that runs scripts/gate.js", () => {
  assert.match(GATE_STEP, /review-tests\/scripts\/gate\.js/);
});
test("S5 gate.js lists the added files with --added-only", () => {
  assert.match(GATE_TEXT, /--added-only/);
});
test("S5 gate.js calls the helper with --test-file", () => {
  assert.match(GATE_TEXT, /--test-file/);
});
caseEnd();

// Fork context: gate.js runs its commands without a shell, so it cannot chain or pipe.
caseBegin("gate-no-shell", "skills/review-tests/scripts/gate.js");
test("S6 gate.js spawns find-tests-for-source.sh", () => {
  assert.match(GATE_TEXT, /find-tests-for-source\.sh/);
});
test("S6 gate.js never runs a command through a shell", () => {
  assert.doesNotMatch(GATE_TEXT, /shell: *true|execSync|(^|[^.A-Za-z0-9_])exec\(/m);
});
caseEnd();

// C1 regression: the gap predicate reads `viable`, never `verdict`.
caseBegin("gate-viable-predicate", "skills/review-tests/scripts/gate.js");
test("S11 a viable candidate is a HIGH gap even when the verdict says new", () => {
  assert.strictEqual(classify("viableVerdictNew", "TL2, scope:issue-specific"), "high=missed-append-target judge=-");
});
test("S11 an append verdict with no viable candidate is no gap", () => {
  assert.strictEqual(classify("appendNoViable", "TL2, scope:issue-specific"), "high=- judge=-");
});
caseEnd();

// C2 regression: the dup-group-keep escape hatch stays shut (gate.js half).
const KEEP = "TL2, scope:issue-specific, dup-group-keep:time-hard-limit";
caseBegin("gate-dup-group-keep-shut", "skills/review-tests/scripts/gate.js");
test("S12 a dup-group-keep tag never waives a viable candidate", () => {
  assert.strictEqual(classify("viable", KEEP), "high=missed-append-target judge=-");
});
test("S12 the tag over an excluded time-hard-limit row is a claim to judge", () => {
  assert.strictEqual(classify("timeHard", KEEP), "high=- judge=dup-group-keep");
});
test("S12 the tag with excluded `-` is a settled HIGH", () => {
  assert.strictEqual(classify("noCandidate", KEEP), "high=unvalidated-dup-group-keep judge=-");
});
test("S12 gate.js validates no size-hard-limit claim against excluded", () => {
  const hits = GATE_TEXT.split("\n").filter((l) => /size-hard-limit/.test(l) && /excluded/.test(l));
  assert.deepStrictEqual(hits, []);
});
caseEnd();

// #2455: every query goes out in one bounded call.
caseBegin("gate-batched-call", "skills/review-tests/scripts/gate.js");
test("S21 gate.js batches the queries as repeated --test-file arguments", () => {
  assert.match(GATE_TEXT, /flatMap|push\(.*--test-file|--test-file.*,/);
});
test("S21 gate.js still limits the batch to tests/", () => {
  assert.match(GATE_TEXT, /"tests\/|'tests\/|\^tests\//);
});
test("S21 the gate step runs with timeout 600000", () => {
  assert.match(GATE_STEP, /600000/);
});
test("S21 the gate stops on the helper's exit 4", () => {
  assert.match(GATE_TEXT, /(status|code|rc|exit)[^;\n]{0,40}[^0-9\n]4([^0-9]|$)/m);
});
test("S21 the per-file invocation wording is gone", () => {
  assert.doesNotMatch(GATE_STEP, /one standalone command per file/);
});
caseEnd();

// CPR-SSOT: the split size 50 lives once, in append-vs-new.md (gate half).
caseBegin("gate-split-size-ssot", "skills/_shared/test-design/append-vs-new.md");
test("S23 gate.js points at append-vs-new.md", () => {
  assert.match(GATE_TEXT, /append-vs-new\.md/);
});
test("S23 neither the gate step nor gate.js copies the split size 50", () => {
  assert.doesNotMatch(GATE_STEP + "\n" + GATE_TEXT, /[Ss]plit[^0-9\n]*(^|[^0-9])50([^0-9]|$)/m);
});
caseEnd();
