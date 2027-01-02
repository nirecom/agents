"use strict";
// What issue-review writes is what the confirm gate reads (#3342, from #1763 and #3329). Real components but gh.
// Run by feature-3342-bulk-verdict.js, which holds the case markers; each export registers the tests of one case.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const X = require("../feature-3342-issue-review/fixture");
const { bashPath } = require("../../../bin/lib/bash-path");

const GATE = X.fwd(path.join(X.ROOT, "skills", "issue-create", "scripts", "eval-confirm-gate.sh"));
const SID = "1763b0c0-2019-4e01-8a9b-0c1d2e3f4e01";
const state = path.join(X.tmp, "gate-state");

// gate(final) -> "<exit code>|<confirm>|<reasons>|<worth_filing>"; one approval is spent per run, so G0 never asks.
function gate(final) {
  fs.mkdirSync(state, { recursive: true });
  execFileSync(process.execPath, [path.join(X.ROOT, "tests", "lib", "filing-approval-rows.js"), state, SID, "typed"]);
  const env = { ...process.env, ...X.gh.env, WORKFLOW_PLANS_DIR: X.plans, WORKFLOW_STATE_DIR: state, HOME: X.tmp, USERPROFILE: X.tmp, CLAUDE_CODE_SESSION_ID: SID, JEV: "off" };
  delete env.GH_REPO;
  const r = spawnSync(bashPath(), [GATE, final], { encoding: "utf8", env, cwd: X.tmp, timeout: 60000 });
  const line = (key) => (new RegExp(`^${key}:[ \\t]*(.*)$`, "m").exec(r.stdout) || [null, "?"])[1].trim();
  return { said: [r.status, line("confirm"), line("reasons"), line("worth_filing")].join("|"), stderr: r.stderr };
}
function chain(artifact, reply) {
  const r = X.settle(X.request(artifact), reply);
  const { said, stderr } = gate(r.out);
  return { ...r, said, stderr };
}

const noWorth = X.answer();
delete noWorth.worth_filing;
const sibling = (n, of) => of({ verdict: "sibling", related: [n] });
const REOPEN = X.answer({ verdict: "reopen", target: 11, same_fix: true });
// [label, survey, reply, review.status, review.worth_filing, what the gate says]
const ROWS = {
  agreed: [
    ["an affirmed issue", X.survey(), X.answer(), "upheld", true, "0|no||true"],
    ["an issue not worth filing", X.survey(), X.answer({ worth_filing: false }), "upheld", false, "0|no||false"],
    ["another related issue alone", sibling(11, X.survey), sibling(12, X.answer), "upheld", true, "0|no||true"],
  ],
  disputed: [
    ["a reopen where the survey found nothing", X.survey(), REOPEN, "disputed", true, "0|yes|G2|true"],
    ["a sibling where the survey found nothing", X.survey(), sibling(12, X.answer), "disputed", true, "0|yes|G2|true"],
  ],
  incomplete: [
    ["worth_filing left out", X.survey(), noWorth, "invalid", null, "0|yes|G4|unknown"],
    ["no JSON", X.survey(), "not json at all", "invalid", null, "0|yes|G4|unknown"],
    ["no answer", X.survey(), undefined, "invalid", null, "0|yes|G4|unknown"],
  ],
};
function rows(kind, title) {
  for (const [label, artifact, reply, status, worth, want] of ROWS[kind]) {
    test(`${title}: ${label}`, () => {
      X.gh.resetCalls();
      const r = chain(artifact, reply);
      assert.deepStrictEqual([r.final.review.status, r.final.review.worth_filing, r.final.verdict], [status, worth, artifact.verdict], r.stdout);
      assert.strictEqual(r.said, want, r.stderr);
      assert.deepStrictEqual(X.gh.calls(), [], "every number is surveyed, so nothing is looked up");
    });
  }
}

const agreed = () => rows("agreed", "an agreed verdict asks nothing at the gate");
const disputed = () => rows("disputed", "a disputed verdict asks through G2");
const incomplete = () => rows("incomplete", "a review that did not complete asks through G4");

module.exports = { agreed, disputed, incomplete };
