#!/usr/bin/env node
"use strict";
// Tests: bin/workflow/lib/session-facts/keys.js, bin/workflow/lib/session-facts/collect.js, bin/lib/codex-review-loop/rounds-note.js, bin/review-rounds-note
// Tags: TL2, session-facts, review-rounds, step-reentry, reentry-limit, table-driven, scope:issue-specific, pwsh-not-required
// #3267 S16 / S17: the session facts grow to FACTS_VERSION=4 with REVIEW_ROUNDS_NOTE (the cap-2
// sentence verbatim from #3267 comment 2) and REENTRY_REMAINING_write_tests / _write_code
// (REENTRY_LIMIT - countSinceAnchor, floored at 0); roundsNote(cap) and its CLI give the sentence.

// TL3 gap: a skill reading the facts inside a live session (write-tests / write-code acting on the
// remaining count) and vs_emit printing the note after a real review round are not exercised here.

// Assumed (the plan fixes neither): the three new keys follow COMPLEXITY_SIGNALS in this order; for a
// cap N other than 2 the sentence starts "Reviews: N in total." and keeps "Round 1 reads the whole change".

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "t3267-facts-"));
after(() => { fs.rmSync(TMP, { recursive: true, force: true }); restore(); });

const F = require("../hooks/feature-2852-reset-allowance/fixture.js");
const KEYS = "bin/workflow/lib/session-facts/keys.js";
const COLLECT = "bin/workflow/lib/session-facts/collect.js";
const NOTE = "bin/lib/codex-review-loop/rounds-note.js";
const NOTE_CLI = path.join(F.ROOT, "bin", "review-rounds-note");

// #3267 comment 2, verbatim.
const CAP2 = "Reviews: 2 in total. Round 1 reads the whole change; round 2 reads only your fixes; normally none follows. Before round 2, sweep the whole change for every defect of the same kind. Report whatever stays unfixed.";

const OLD_KEYS = [
  "FACTS_VERSION", "SESSION_ID", "PLANS_DIR", "CONTROL_DIR", "GATE_CONFIRM_TESTS", "GATE_CONFIRM_CODE",
  "COMPLEXITY_LEVEL_write_tests", "COMPLEXITY_LEVEL_write_code", "COMPLEXITY_MODEL_write_tests",
  "COMPLEXITY_MODEL_write_code", "COMPLEXITY_SIGNALS",
];
const NEW_KEYS = ["REVIEW_ROUNDS_NOTE", "REENTRY_REMAINING_write_tests", "REENTRY_REMAINING_write_code"];

const tag = { provenance: "declared", origin: "fixture-3267" };
let trig = 0;
const re = (step) => Object.assign({ kind: "step_reentry", step, cause: "reset", trigger_id: `reset:${++trig}` }, tag);
const approve = (step) => Object.assign({ kind: "reentry_approval", step, reason: `step=${step} kind=reentry-approval over-limit fixture` }, tag);
const times = (n, f) => Array.from({ length: n }, f);

let sidN = 0;
function session(extra) {
  const sid = `t3267-facts-${++sidN}-${process.pid}`;
  F.seed(sid, [...F.history("write_tests", []), ...extra]);
  return sid;
}
// facts(sid) -> { keys, map } from collectSessionFacts.
async function facts(sid) {
  const r = await F.need(COLLECT, "collectSessionFacts")(sid);
  const keys = [];
  const map = {};
  for (const l of r.lines) {
    const i = l.indexOf("=");
    keys.push(l.slice(0, i));
    map[l.slice(0, i)] = l.slice(i + 1);
  }
  return { keys, map, exitCode: r.exitCode };
}

caseBegin("facts-version-4-and-key-order", "bin/workflow/lib/session-facts/keys.js");
test("FACTS_VERSION is 4 and the keys are the eleven of version 3 followed by the three new ones", () => {
  const k = F.need(KEYS);
  assert.strictEqual(k.FACTS_VERSION, 4);
  assert.deepStrictEqual(k.FACTS_KEYS, [...OLD_KEYS, ...NEW_KEYS]);
});
caseEnd();

caseBegin("facts-print-version-and-rounds-note", "bin/workflow/lib/session-facts/collect.js");
test("the collected lines carry FACTS_VERSION=4, every key in order and the cap-2 sentence verbatim", async () => {
  const f = await facts(session([]));
  assert.strictEqual(f.exitCode, 0);
  assert.deepStrictEqual(f.keys, [...OLD_KEYS, ...NEW_KEYS], "every key once, in contract order");
  assert.strictEqual(f.map.FACTS_VERSION, "4");
  assert.strictEqual(f.map.REVIEW_ROUNDS_NOTE, CAP2, "the cap-2 sentence of #3267 comment 2");
});
caseEnd();

caseBegin("facts-reentry-remaining-counts-from-anchor", "bin/workflow/lib/session-facts/collect.js");
test("REENTRY_REMAINING_* is REENTRY_LIMIT minus the reentries since the anchor, never below 0", async () => {
  const ROWS = [
    ["no reentry", [], "3", "3"],
    ["one write_tests reentry", [re("write_tests")], "2", "3"],
    ["two write_code reentries", [re("write_code"), re("write_code")], "3", "1"],
    ["four write_tests reentries floor at 0", times(4, () => re("write_tests")), "0", "3"],
    ["three, an approval, one more", [...times(3, () => re("write_tests")), approve("write_tests"), re("write_tests")], "2", "3"],
    ["an approval of write_code does not reset write_tests",
      [...times(3, () => re("write_tests")), approve("write_code")], "0", "3"],
  ];
  for (const [label, events, tests, code] of ROWS) {
    const f = await facts(session(events));
    assert.deepStrictEqual([f.map.REENTRY_REMAINING_write_tests, f.map.REENTRY_REMAINING_write_code], [tests, code], label);
  }
});
caseEnd();

caseBegin("rounds-note-cap-2-verbatim-and-other-caps", "bin/lib/codex-review-loop/rounds-note.js");
test("roundsNote(2) is the comment-2 sentence; another cap states its own total", () => {
  const roundsNote = F.need(NOTE, "roundsNote");
  assert.strictEqual(roundsNote(2), CAP2);
  for (const cap of [3, 4]) {
    const s = roundsNote(cap);
    assert.strictEqual(typeof s, "string", `cap ${cap}: a string`);
    assert.ok(s.startsWith(`Reviews: ${cap} in total.`), `cap ${cap}: states its total: ${s}`);
    assert.ok(s.includes("Round 1 reads the whole change"), `cap ${cap}: round 1 reads the whole change: ${s}`);
    assert.ok(!s.includes("Reviews: 2"), `cap ${cap}: no cap-2 count: ${s}`);
    assert.ok(!s.includes("\n"), `cap ${cap}: one line`);
  }
});
caseEnd();

// The CLI may be a node or a shell script; run it with the interpreter its shebang names.
function runNoteCli(args) {
  const first = fs.readFileSync(NOTE_CLI, "utf8").split("\n")[0];
  const cmd = /node/.test(first) ? process.execPath : "bash";
  return spawnSync(cmd, [NOTE_CLI, ...args], { encoding: "utf8", cwd: TMP, env: process.env });
}

caseBegin("rounds-note-cli-prints-one-line", "bin/review-rounds-note");
test("bin/review-rounds-note --cap 2 prints the sentence; a missing or non-positive cap is refused", () => {
  assert.ok(fs.existsSync(NOTE_CLI), "bin/review-rounds-note exists");
  const r = runNoteCli(["--cap", "2"]);
  assert.strictEqual(r.status, 0, `exit 0: ${r.stderr}`);
  assert.strictEqual(r.stdout.replace(/\r?\n$/, ""), CAP2);
  const ROWS = [["no --cap", []], ["cap 0", ["--cap", "0"]], ["cap not a number", ["--cap", "two"]]];
  for (const [label, args] of ROWS) {
    const bad = runNoteCli(args);
    assert.notStrictEqual(bad.status, 0, `${label}: refused`);
    assert.strictEqual(bad.stdout, "", `${label}: nothing on stdout`);
  }
});
caseEnd();
