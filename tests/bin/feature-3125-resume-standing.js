"use strict";
// tests/bin/feature-3125-resume-standing.js
// Tests: bin/lib/resume-session/standing.js, bin/lib/resume-session/session-upstream-view.js, bin/resume-session-detect
// Tags: TL2, scope:issue-specific, issue-3125, session-handover, resume-session
//
// #3125: a resumed session reads its own standing first, whatever the progress file of its session-upstream says.
// `standing` is a text. Checked in it are the session ids and the role word of `bin/pm-state role`, never its wording.
// TL3 gap: whether the model of a resumed session acts on `standing` before it reads the progress file.
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const F = require("../lib/session-handover-fixture");
const { upstreamAt, untouched } = require("./feature-3334-handover-inherit/states");

after(F.cleanup);

const { P } = F;
const DISMISSED = "# Session progress\n\n## Current state\nThis session is no longer the PM; it was dismissed and hands everything to another session.\n";
const HOLDS = "# Session progress\n\n## Current state\nThis session is the PM and goes on.\n";
const progress = (sid, text) => fs.writeFileSync(F.load("hooks/lib/progress-file").progressPathFor(sid), text);
const view = (upstreamSid, downstreamSid) => F.load("bin/lib/resume-session/session-upstream-view.js").buildUpstreamView({ upstreamSid, downstreamSid });
const inherit = (up, down) => F.load("hooks/pm-session/inherit.js").inherit(down, `--from ${up}`, Date.now(), { session_id: down, cwd: F.REPO }, {});
const says = (text, word) => new RegExp(`\\b${word}\\b`, "i").test(text);

function pmSession() {
  const sid = F.nextSid();
  P.seedPm(sid, P.pm({ id: F.load("hooks/pm-session/pm-id.js").newPmId() }), { ctx: { cwd: F.REPO } });
  return sid;
}
// leads(v) -> the standing of a view, once it is known to come before everything else in it.
function leads(v) {
  assert.strictEqual(Object.keys(v)[0], "standing");
  assert.ok(typeof v.standing === "string" && v.standing.trim(), "standing is a text");
  return v.standing;
}

caseBegin("standing-of-a-pm", "bin/lib/resume-session/standing.js");
test("the PM that took over is told it is the PM, though the progress file tells of a dismissal", () => {
  const up = pmSession();
  const down = untouched();
  progress(up, DISMISSED);
  inherit(up, down);
  const v = view(up, down);
  const text = leads(v);
  assert.ok(v.progress_file, "the progress file is still named");
  assert.ok(text.includes(down) && says(text, "pml1"), text);
  assert.ok(!says(text, "retired"), text);
});
test("a PM that a later session took over is told it is retired, though the progress file says it goes on", () => {
  const first = pmSession();
  const [second, third] = [untouched(), untouched()];
  inherit(first, second);
  inherit(second, third);
  progress(first, HOLDS);
  const text = leads(view(first, second));
  assert.ok(says(text, "retired") && text.includes(third), text);
});
test("a session that did not take the PM over is not told it is the PM", () => {
  const up = pmSession();
  const text = leads(view(up, untouched()));
  assert.ok(says(text, "workflow"), text);
});
caseEnd();

caseBegin("standing-of-a-workflow-session", "bin/lib/resume-session/session-upstream-view.js");
test("it names both sessions, and does not change with what the progress file says", () => {
  const texts = [DISMISSED, HOLDS].map((content) => {
    const [up, down] = [upstreamAt("run_tests"), untouched()];
    progress(up, content);
    const text = leads(view(up, down));
    assert.ok(text.includes(up) && text.includes(down), text);
    return text.replaceAll(up, "<up>").replaceAll(down, "<down>");
  });
  assert.strictEqual(texts[0], texts[1]);
});
test("a refused takeover does not read like one that succeeded", () => {
  const up = upstreamAt("run_tests");
  const [taken, busy] = [untouched(), F.workflowAt("outline")];
  const refused = view(up, busy);
  assert.strictEqual(refused.inherit_result.ok, false);
  const done = view(up, taken);
  assert.strictEqual(done.inherit_result.ok, true, done.inherit_result.error);
  assert.notStrictEqual(leads(refused).replaceAll(busy, "<down>"), leads(done).replaceAll(taken, "<down>"));
});
test("it leads the answer too when nothing is known of the session-upstream, or its id is malformed", () => {
  const down = untouched();
  for (const up of [F.nextSid(), "../x"]) {
    const v = view(up, down);
    assert.strictEqual(v.availability, "none");
    assert.ok(leads(v).includes(down));
  }
});
caseEnd();

caseBegin("standing-in-the-json", "bin/resume-session-detect");
test("--from prints standing as the first field", () => {
  const [up, down] = [upstreamAt("run_tests"), untouched()];
  const r = F.node("bin/resume-session-detect", ["--from", up], { env: { CLAUDE_CODE_SESSION_ID: down } });
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(leads(r.json).includes(down));
});
caseEnd();
