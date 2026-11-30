"use strict";
// Stage-form acceptance pattern cases called from ../fix-2514-mark-step-sentinel-validity.js, which
// owns the case markers and the isolate() pins. Each export takes the node:test context and runs subtests.
// #3170 S3-2: the first term of WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED becomes
// `(run-[A-Za-z0-9_-]+|intent|outline|detail)`: a run id as before, or one plan stage name
// (PLAN_AUDIT_STAGES order) for the stage form. Anything else in that slot does not match.
// TL3 gap: the permissions.ask dialog that gates the sentinel in a live session is not driven; only
// the pattern the handler and the classifiers share is checked.
const assert = require("node:assert");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const SP = require(path.join(ROOT, "hooks/lib/sentinel-patterns.js"));
const RE = SP.SUPERVISOR_VERDICT_ACCEPTED_RE_DQ;
const REASON = "reviewed with the user at the cap";
const cmd = (first) => `echo "<<WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED: ${first} ${REASON}>>"`;

const ACCEPTS = ["intent", "outline", "detail", "run-0001", "run-a_b-C9"];
const REJECTS = [
  "Intent", "DETAIL", "details", "detail2", "outlines", "xintent", "plan", "research", "clarify_intent",
  "stage:detail", "detail-", "run-", "run", "run_0001", "run-0001;rm", "detail;rm", "$(id)", "`id`",
  "detail|x", "intent&x", "",
];

async function firstTerm(t) {
  for (const first of ACCEPTS) {
    await t.test(`accepts the first term ${JSON.stringify(first)} and captures it with the reason`, () => {
      const m = cmd(first).match(RE);
      assert.ok(m, `no match for ${first}`);
      assert.strictEqual(m[1], first);
      assert.strictEqual(m[2], REASON);
    });
  }
  for (const first of REJECTS) {
    await t.test(`rejects the first term ${JSON.stringify(first)}`, () => {
      assert.strictEqual(RE.test(cmd(first)), false);
    });
  }
}

async function reasonAndLookalike(t) {
  await t.test("rejects a stage name with no reason", () => {
    assert.strictEqual(RE.test(`echo "<<WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED: detail>>"`), false);
  });
  await t.test("two spaces before the reason never widen the first term past the stage name", () => {
    const m = `echo "<<WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED: detail  ${REASON}>>"`.match(RE);
    assert.ok(!m || m[1] === "detail", "the first term never absorbs whitespace");
  });
  await t.test("the look-alike pattern still classifies a stage-form sentinel", () => {
    assert.ok(SP.SUPERVISOR_VERDICT_ACCEPTED_LOOKSLIKE_RE.test(cmd("detail")));
  });
}

module.exports = { firstTerm, reasonAndLookalike };
