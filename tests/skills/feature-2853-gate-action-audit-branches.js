"use strict";
// tests/skills/feature-2853-gate-action-audit-branches.js
// Tests: skills/make-outline-plan/SKILL.md, skills/make-detail-plan/SKILL.md, bin/workflow/lib/next-step/gate-mode.js
// Tags: scope:issue-specific, TL1, pre-confirm-audit, next-step-gate, confirm-gate, test-lang-exception:text-only, issue-3183
// #2853: the plan-stage gate gains audit-wait / audit-block; gate-mode.js and the two planner skills
// name them. CPA-3 and the glossary are matched to gate-mode.js by bin/check-md-contracts (gate-actions).
// TL3 gap: text-only; whether a live model takes these branches needs a real Claude Code session.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel), "utf8"); } catch (e) { return ""; } };
const NEW = ["audit-wait", "audit-block"];
let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else { failures += 1; console.log(`FAIL ${name} :: ${String(detail).replace(/\s+/g, " ").slice(0, 300)}`); }
}
// checked(fn) -> a node:test body that fails when any check() inside fn fails.
const checked = (fn) => () => {
  const before = failures;
  fn();
  assert.strictEqual(failures - before, 0, "check(s) failed; see the FAIL lines above");
};
after(() => console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`));

// skillNamesBoth(rel): the skill file names both audit branches.
function skillNamesBoth(rel) {
  const text = read(rel);
  check(`(a) ${rel} readable`, text.length > 0, rel);
  for (const v of NEW) check(`(a) ${rel} mentions ${v}`, text.includes(v), "absent");
}

// The vocabulary gate-mode.js can print: the keys of its HINTS table.
function gateVocabulary() {
  const m = /const HINTS = \{([\s\S]*?)\n\};/.exec(read("bin/workflow/lib/next-step/gate-mode.js"));
  if (!m) return [];
  const keys = [];
  for (const k of m[1].matchAll(/^\s{2}(?:"([a-z-]+)"|([a-z]+)):/gm)) keys.push(k[1] || k[2]);
  return keys.sort();
}

caseBegin("(a) make-outline-plan names both audit branches", "skills/make-outline-plan/SKILL.md");
test("(a) make-outline-plan names both audit branches", checked(() => skillNamesBoth("skills/make-outline-plan/SKILL.md")));
caseEnd();

caseBegin("(a) make-detail-plan names both audit branches", "skills/make-detail-plan/SKILL.md");
test("(a) make-detail-plan names both audit branches", checked(() => skillNamesBoth("skills/make-detail-plan/SKILL.md")));
caseEnd();

caseBegin("(c) gate-mode.js vocabulary includes the audit values", "bin/workflow/lib/next-step/gate-mode.js");
test("(c) gate-mode.js vocabulary includes the audit values", checked(() => {
  const vocab = gateVocabulary();
  check("(c) HINTS table parsed", vocab.length >= 4, JSON.stringify(vocab));
  for (const v of NEW) check(`(c) gate-mode.js HINTS has ${v}`, vocab.includes(v), JSON.stringify(vocab));
  const header = read("bin/workflow/lib/next-step/gate-mode.js").split("\n").slice(0, 8).join(" ");
  for (const v of vocab) check(`(c) gate-mode.js header comment lists ${v}`, header.includes(v), header);
}));
caseEnd();
