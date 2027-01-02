"use strict";
// Steps shared by the two make-outline-plan driver tests (#3331). No case markers.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { H, make, nodeStub } = require("./kit");
const { envStub, assertReaches } = require("../feature-3331-drivers/env-stub");
const APPROVAL = require(path.join(H.ROOT, "hooks", "workflow-state", "completion-approval"));

const WRAPPER = "skills/make-outline-plan/scripts/run-codex-review-loop.sh";
const COPIED = "This sentence stands in the fixture intent and is copied.";
const OTHER = "Another sentence of the fixture intent that is long enough.";
const MARK = 'echo "<<WORKFLOW_MARK_STEP_research_complete>>"';

function makeOutline() {
  const K = make("make-outline-plan", (W) => ({
    assembly: { rel: "skills/_shared/assemble-mandatory.sh", stub: W.script("assembly") },
    wrapper: { rel: WRAPPER, stub: envStub(W, "wrapper") },
    glossary: { rel: "bin/check-glossary-drift", stub: nodeStub(W, "glossary", "bin/check-glossary-drift") },
  }));
  const { W, at, plan } = K;
  K.stubs.glossary.set({});
  K.stubs.wrapper.set({});

  // ready(sid): a session whose intent exists and whose stage model is stored; started(): the planner is running.
  function ready(sid = W.session("outline")) {
    fs.writeFileSync(plan(sid, "intent"), `# Intent\n\n## Issues\n\n- #1\n\n## Scope\n\n${COPIED}\n${OTHER}\n`);
    approve(sid, "clarify_intent");
    return sid;
  }
  // approve(sid, step): the user's approval of the plan file as it is now.
  function approve(sid, step) {
    APPROVAL.recordPlanApproval(sid, step, { source: "confirm-sentinel", artifactSha: APPROVAL.computeArtifactSha(sid, step), artifactHashStatus: "recorded", reason: "fixture" });
  }
  function started(id) {
    const sid = ready(id);
    K.evaluated(sid, "S2-architecture");
    H.assertAction(at(sid, "start"), "judge");
    H.assertAction(at(sid, "skip", { result: "false" }), "launch-planner");
    return sid;
  }
  // draft(sid, line): the planner wrote the outline holding that line and returned it.
  function draft(sid, line = "Fixture approach.", point = "draft") {
    const text = `# Confirmed Approach\n\n## Adopted approach\n\n${line}\n`;
    fs.writeFileSync(plan(sid, "outline"), text);
    return at(sid, point, point === "draft" ? { input: text } : {});
  }
  const reply = (sid, ...lines) => at(sid, "draft", { input: `${lines.join("\n")}\n` });
  function reviewed() {
    const sid = started();
    H.assertAction(draft(sid), "run");
    return sid;
  }
  function approved() {
    const sid = reviewed();
    H.assertAction(at(sid, "exit", { result: 0 }), "judge");
    return sid;
  }
  function assertReview(r, sid) {
    H.assertAction(r, "run");
    assertWrapper(r, sid, []);
  }
  // assertWrapper(r, sid, args): the one command is the wrapper, and it gets this session and plans dir.
  function assertWrapper(r, sid, args) {
    assert.deepStrictEqual(K.named(r).map((c) => [c.kind, c.tool]), [["RUN", WRAPPER]], r.show);
    assertReaches(W, K.run.root, r.runs[0], K.stubs.wrapper, { sid, args });
  }
  // assertReprompt(sid, r): back to the planner with the model of the first launch, the file it writes and nothing to run.
  function assertReprompt(sid, r) {
    H.assertAction(r, "reprompt");
    assert.strictEqual(r.kv.MODEL, K.modelOf(sid, "outline"), r.show);
    assert.strictEqual(H.fwd(r.kv.OUTLINE_MD), H.fwd(plan(sid, "outline")), r.show);
    assert.deepStrictEqual(r.cmds, [], r.show);
  }
  return Object.assign(K, { approve, ready, started, draft, reply, reviewed, approved, assertReview, assertWrapper,assertReprompt });
}

module.exports = { makeOutline, WRAPPER, COPIED, OTHER, MARK };
