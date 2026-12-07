"use strict";
// Tests: agents/plan-skip-judge.md, agents/complexity-judge.md, skills/_shared/jev-two-stage-judge.md
// Tags: TL2, agents, jev, two-stage, judgment-header, static, prompt-contract, plan-skip-judge, complexity-judge, scope:issue-specific
// #2985 D2: both judge subagents and JJ-2 read the judgment target from the Jev input header
// (`point`, `target`), not from the dispatch prompt. plan-skip-judge picks its checklist from the
// header's `target` and outputs nothing when the header has no target or names another point;
// complexity-judge answers `SIGNALS: S0-undecidable` when the header's `point` is not its own.
// The checks look for the identifiers on one directive line, not for exact wording.
// TL3 gap (what this test does NOT catch):
// - a real subagent following the directive
// Closest-to-action mitigation: tests/agents/TL3-agent-plan-skip-judge-target.js (RUN_TL3).
const { caseBegin, caseEnd } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const REPO = path.resolve(__dirname, "..", "..");
const read = (rel) => fs.readFileSync(path.join(REPO, rel), "utf8").replace(/\r\n/g, "\n");

// The body of the "## <name>" section (up to the next "## " heading).
function section(text, heading) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === heading);
  assert.ok(start >= 0, `section "${heading}" exists`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^## /.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

// The directive lines of body that carry every one of the given patterns.
const linesWith = (body, res) => body.split("\n").filter((l) => res.every((re) => re.test(l)));

const HEADER = /\bheader\b/i;
const POINT = /`point`/;
const TARGET = /`target`/;
const NOTHING = /\b(output|emit|return|print|write)s?\s+nothing\b|\bno output\b|\bempty output\b/i;

caseBegin("plan-skip-judge-reads-header-target", "agents/plan-skip-judge.md");
test("plan-skip-judge: the header's `target` decides the checklist", () => {
  const input = section(read("agents/plan-skip-judge.md"), "## Input");
  const hits = linesWith(input, [HEADER, TARGET, /\bchecklist\b/i]);
  assert.ok(hits.length >= 1, `an Input line names the header's \`target\` and the checklist:\n${input}`);
});
test("plan-skip-judge: no target or another point -> output nothing", () => {
  const input = section(read("agents/plan-skip-judge.md"), "## Input");
  const hits = linesWith(input, [TARGET, POINT, NOTHING]);
  assert.ok(hits.length >= 1, `an Input line names \`target\`, \`point\` and an output-nothing rule:\n${input}`);
  assert.ok(/outline-skip/.test(input) && /detail-skip/.test(input), `Input names both skip points:\n${input}`);
});
test("plan-skip-judge: the prompt no longer names the target", () => {
  const text = read("agents/plan-skip-judge.md");
  assert.ok(!/Your prompt names the target/.test(text), "the retired prompt-names-the-target directive is gone");
});
caseEnd();

caseBegin("complexity-judge-checks-header-point", "agents/complexity-judge.md");
test("complexity-judge: a header `point` other than complexity-judge -> SIGNALS: S0-undecidable", () => {
  const input = section(read("agents/complexity-judge.md"), "## Input");
  const hits = linesWith(input, [HEADER, POINT, /complexity-judge/, /`?SIGNALS: S0-undecidable`?/]);
  assert.strictEqual(hits.length, 1, `one Input line ties the header \`point\` to S0-undecidable:\n${input}`);
});
caseEnd();

caseBegin("jj2-names-header-point-and-target", "skills/_shared/jev-two-stage-judge.md");
test("JJ-2: the judgment target is in the Jev input header (`point`, `target`)", () => {
  const jj2 = section(read("skills/_shared/jev-two-stage-judge.md"), "## JJ-2 Subagent (only on `RESULT=need-subagent`)");
  const hits = linesWith(jj2, [HEADER, POINT, TARGET]);
  assert.strictEqual(hits.length, 1, `one JJ-2 line names the header's \`point\` and \`target\`:\n${jj2}`);
  assert.ok(/\bprompt\b/i.test(hits[0]), `the line says the prompt does not name the target: ${hits[0]}`);
});
caseEnd();
