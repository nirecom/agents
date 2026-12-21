#!/usr/bin/env node
// tests/hooks/feature-2820-stage-to-step-compat.js
// Tests: hooks/lib/temporary-migrations/stage-to-step/index.js
// Tags: TL2, hooks, workflow-step, plan-artifact-name, compat-layer, glossary, migration, scope:issue-specific
// #2820: the stage -> step compat layer. Legacy glossary stage values, legacy glossary_check records and
// each CLI's legacy --stage value map onto workflow step names.
"use strict";

const { after, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
after(() => restore());

const COMPAT = path.join(__dirname, "..", "..", "hooks/lib/temporary-migrations/stage-to-step/index.js");
const M = require(COMPAT);
const LEGACY = {
  intent: "clarify_intent", outline: "outline", detail: "detail",
  tests: "review_tests", code: "review_security", docs: "review_docs",
};
// Swallows stderr while fn runs and returns what was written.
function captureStderr(fn) {
  const orig = process.stderr.write;
  let text = "";
  process.stderr.write = (chunk) => { text += String(chunk); return true; };
  try {
    return { value: fn(), stderr: text };
  } finally {
    process.stderr.write = orig;
  }
}

caseBegin("legacy glossary stage map covers every old value", "hooks/lib/temporary-migrations/stage-to-step/index.js");
test("LEGACY_GLOSSARY_STAGE_TO_STEP maps the six legacy values and nothing else", () => {
  assert.deepEqual(Object.assign({}, M.LEGACY_GLOSSARY_STAGE_TO_STEP), LEGACY);
});
test("stepOfLegacyGlossaryStage: legacy value -> step, anything else -> null", () => {
  for (const [stage, step] of Object.entries(LEGACY)) assert.equal(M.stepOfLegacyGlossaryStage(stage), step, stage);
  for (const v of ["review_tests", "clarify_intent", "write_code", "bogus", "", undefined, null, "constructor", "__proto__", "toString", "Tests"]) {
    assert.equal(M.stepOfLegacyGlossaryStage(v), null, String(v));
  }
});
caseEnd();

caseBegin("normalizeGlossaryRecord rewrites a legacy record to step", "hooks/lib/temporary-migrations/stage-to-step/index.js");
test("normalizeGlossaryRecord: stage without step becomes step, stage dropped, other fields kept", () => {
  const legacy = { v: 1, stage: "tests", fingerprint: "f".repeat(64), findings: [], grants: [], ledger_grants: [{ norm: "a", discrim: "d1" }] };
  const copy = JSON.parse(JSON.stringify(legacy));
  const got = M.normalizeGlossaryRecord(legacy);
  assert.deepEqual(got, { v: 1, step: "review_tests", fingerprint: "f".repeat(64), findings: [], grants: [], ledger_grants: [{ norm: "a", discrim: "d1" }] });
  assert.equal("stage" in got, false);
  assert.deepEqual(legacy, copy, "the input record is not mutated");
  for (const [stage, step] of Object.entries(LEGACY)) assert.equal(M.normalizeGlossaryRecord({ v: 1, stage }).step, step, stage);
});
test("normalizeGlossaryRecord: a record that already has step is left as it is, and is idempotent", () => {
  assert.deepEqual(M.normalizeGlossaryRecord({ v: 1, step: "review_docs", grants: [] }), { v: 1, step: "review_docs", grants: [] });
  for (const rec of [{ v: 1, stage: "code", grants: [] }, { v: 1, step: "outline" }]) {
    const once = M.normalizeGlossaryRecord(rec);
    assert.deepEqual(M.normalizeGlossaryRecord(once), once, JSON.stringify(rec));
  }
  const both = { v: 1, stage: "tests", step: "outline", grants: [] };
  assert.equal(M.normalizeGlossaryRecord(both), both, "both keys: the same object, stage kept");
});
caseEnd();

caseBegin("stepOfLegacyStageArg maps each CLI's legacy --stage values", "hooks/lib/temporary-migrations/stage-to-step/index.js");
test("stepOfLegacyStageArg: per-CLI value sets, with the deprecation on stderr", () => {
  const plan = { intent: "clarify_intent", outline: "outline", detail: "detail" };
  const table = { "check-glossary-drift": LEGACY, "plan-artifact-path": plan, "plan-link": plan };
  for (const [cli, map] of Object.entries(table)) {
    for (const [v, step] of Object.entries(map)) {
      const r = captureStderr(() => M.stepOfLegacyStageArg(cli, v));
      assert.equal(r.value, step, `${cli} ${v}`);
      assert.match(r.stderr, /--stage is deprecated; use --step/, `${cli} ${v}`);
    }
  }
});
test("stepOfLegacyStageArg: a value outside the CLI's set is null, with nothing on stderr", () => {
  const outside = [];
  for (const cli of ["check-glossary-drift", "plan-artifact-path", "plan-link"]) {
    for (const v of ["constructor", "__proto__", "", undefined]) outside.push([cli, v]);
  }
  outside.push(["plan-link", "tests"], ["plan-artifact-path", "docs"], ["check-glossary-drift", "review_tests"],
    ["plan-link", "clarify_intent"], ["plan-link", "bogus"], ["unknown-cli", "intent"], ["constructor", "intent"], [undefined, "intent"]);
  for (const [cli, v] of outside) {
    assert.deepEqual(captureStderr(() => M.stepOfLegacyStageArg(cli, v)), { value: null, stderr: "" }, `${cli} ${String(v)}`);
  }
});
caseEnd();

caseBegin("the compat module sits inside one temporary migration block", "hooks/lib/temporary-migrations/stage-to-step/index.js");
test("the module is wrapped in the stage -> step BEGIN / deletion-condition / END block", () => {
  const lines = fs.readFileSync(COMPAT, "utf8").split(/\r?\n/);
  const begin = lines.findIndex((l) => /^\/\/ --- BEGIN temporary: workflow stage -> workflow step migration added \d{4}-\d{2}-\d{2} ---$/.test(l));
  assert.ok(begin >= 0, "BEGIN line");
  assert.match(lines[begin + 1] || "", /^\/\/ deletion-condition: \S/);
  const end = lines.findIndex((l) => /^\/\/ --- END temporary: workflow stage -> workflow step migration ---$/.test(l));
  assert.ok(end > begin, "END line after BEGIN");
  const code = (from, to) => lines.slice(from, to).filter((l) => l.trim() && !/^\s*(\/\/|"use strict";)/.test(l));
  assert.deepEqual(code(0, begin), [], "no code before BEGIN");
  assert.deepEqual(code(end + 1, lines.length), [], "no code after END");
});
caseEnd();
