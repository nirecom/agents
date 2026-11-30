"use strict";
// Tests: hooks/workflow-state/glossary-check/scope.js, hooks/workflow-state/glossary-check/record.js, bin/check-glossary-drift
// Tags: TL2, hooks, workflow-state, glossary, glossary-check, fingerprint, scope:issue-specific
// #2529 T7-2 (invariant I-FP, input 2): an added heading surfaces DRIFT on rescan for all six
// stages, a linked worktree reads its own glossary (#2770), and a repo with no glossary files
// records an empty digest. To fit the 180s per-test budget, each combined glossary change staling
// the record runs in feat-2529-glossary-fingerprint-glossary-ra.js (R-A stages) and
// feat-2529-glossary-fingerprint-glossary-rs.js (R-S stages).
// Fixture: tests/lib/glossary-check-fixture.js; part: ./feat-2529-glossary-fingerprint-inputs/glossary.js.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");
const { noNewFailures } = require("../lib/case-verdict");

const restoreIsolation = isolate();
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "g2529-transcripts-"));
delete process.env.CLAUDE_PROJECT_DIR;
process.chdir(os.tmpdir());

const F = require("../lib/glossary-check-fixture");
const glossary = require("./feat-2529-glossary-fingerprint-inputs/glossary");
after(() => {
  restoreIsolation();
  F.finish();
});

caseBegin("each combined glossary change stales the record and the session worktree glossary is read","hooks/workflow-state/glossary-check/scope.js");
test("each combined glossary change stales the record and the session worktree glossary is read", () => noNewFailures(F.failureCount, () => {
  try {
    glossary.runHeading();
    glossary.runLinkedWorktree();
    glossary.runNoGlossary();
  } catch (e) {
    F.check("glossary input ran to the end", false, (e && e.stack) || e);
  }
}));
caseEnd();

// #3169: the approved variant set through the CLI and the handler (part: ./feat-2529-glossary-fingerprint-inputs/variant-set.js).
const variantSet = require("./feat-2529-glossary-fingerprint-inputs/variant-set");
caseBegin("a grant's approved variant set carries across re-records (#3169)", "hooks/workflow-state/glossary-check/record.js");
test("a grant's approved variant set carries across re-records (#3169)", () => noNewFailures(F.failureCount, () => {
  try {
    variantSet.runCli();
  } catch (e) {
    F.check("variant set (CLI) ran to the end", false, (e && e.stack) || e);
  }
}));
caseEnd();

// #3169: outline / detail leave `## Issues` out of the scan; a DRIFT line names the whole-file line.
const DRIFT_RE = /DRIFT: (\S+) "([^"]*)" -> "([^"]*)" at (.+):(\d+)\s*$/;
const driftHits = (out) => String(out).split(/\r?\n/).map((l) => DRIFT_RE.exec(l)).filter(Boolean)
  .map((m) => ({ step: m[1], variant: m[2], file: F.slash(m[4]), line: Number(m[5]) }));
function issuesExcluded() {
  for (const step of ["outline", "detail"]) {
    const title = step === "outline" ? "Outline" : "Detail";
    const issues = `## Issues\n\n- #1 fixture ${F.VARIANT} title\n\n`;
    const body = (word) => `# ${title}\n\n${issues}## Approach\n\nEach ${word} is checked.\n`;
    const repo = F.mkRepo(`issues-${step}`);
    const sid = F.seedSession(`issues-${step}`, step, { cwd: repo, planBody: body(F.TERM) });
    const only = F.drift(sid, step, repo, false);
    F.check(`#3169 ${step}: a variant only under ## Issues is not DRIFT (exit 0)`,
      only.code === 0 && driftHits(only.out).length === 0, `${only.code} ${only.out} ${only.err}`);
    F.writePlan(sid, step, body(F.VARIANT));
    const both = F.drift(sid, step, repo, false);
    const hits = driftHits(both.out);
    // Line 9 is the Approach line; line 5 (the Issues line) is also the unmapped range index.
    F.check(`#3169 ${step}: with the variant also under ## Approach only that line (9) is DRIFT`,
      both.code === 1 && hits.length === 1 && hits[0].step === step && hits[0].variant === F.VARIANT &&
      hits[0].file.endsWith(`${sid}-${step}.md`) && hits[0].line === 9, `${both.code} ${both.out} ${both.err}`);
  }
}
caseBegin("outline and detail leave ## Issues out of the drift scan (#3169)", "bin/check-glossary-drift");
test("outline and detail leave ## Issues out of the drift scan (#3169)", () => noNewFailures(F.failureCount, () => {
  try {
    issuesExcluded();
  } catch (e) {
    F.check("## Issues exclusion ran to the end", false, (e && e.stack) || e);
  }
}));
caseEnd();

// #2969: provenanceFingerprint takes definitionMatch; only "skip" adds inputs.definition_match, so a
// compared Definition keeps the pre-#2969 inputs JSON and sha (pinned below over a fixed rule file).
const assert = require("node:assert");
const scopeMod = () => require(path.resolve(__dirname, "..", "..", "hooks/workflow-state/glossary-check/scope.js"));
const RULE_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "f2969-rules-")), "rule.js");
fs.writeFileSync(RULE_FILE, "rule-fixture\n");
const provFp = (extra) => scopeMod().provenanceFingerprint(Object.assign({ ops: "a".repeat(64), approvalSha: "b".repeat(64), ruleModules: [RULE_FILE] }, extra));
const PINNED_FP = "f1939e39bb3c7c088f2968981c40e164d50e0448c6b2684316dfca412863fa11";
const PINNED_RULES = "1272d1619c830b64545ccba4dee4ccc434ad2f067e93d9ca700fef19b23f6027";

caseBegin("#2969 provenanceFingerprint without skip keeps the pre-2969 inputs and sha","hooks/workflow-state/glossary-check/scope.js");
test("#2969 provenanceFingerprint without skip keeps the pre-2969 inputs and sha", () => {
  for (const extra of [{}, { definitionMatch: "compare" }, { definitionMatch: undefined }, { definitionMatch: "SKIP" },
    { definitionMatch: "skip\n" }, { definitionMatch: true }]) {
    const r = provFp(extra);
    assert.deepStrictEqual(r.inputs, { ops: "a".repeat(64), intent_rows: "b".repeat(64), rules: PINNED_RULES }, `inputs for ${JSON.stringify(extra)}`);
    assert.strictEqual(r.fingerprint, PINNED_FP, `fingerprint for ${JSON.stringify(extra)}`);
  }
});
caseEnd();

caseBegin("#2969 provenanceFingerprint with skip adds inputs.definition_match and moves the sha","hooks/workflow-state/glossary-check/scope.js");
test("#2969 provenanceFingerprint with skip adds inputs.definition_match and moves the sha", () => {
  const r = provFp({ definitionMatch: "skip" });
  assert.deepStrictEqual(r.inputs, { ops: "a".repeat(64), intent_rows: "b".repeat(64), rules: PINNED_RULES, definition_match: "skip" });
  assert.notStrictEqual(r.fingerprint, PINNED_FP, "skip shares the compared fingerprint");
  assert.match(r.fingerprint, /^[0-9a-f]{64}$/);
});
caseEnd();
