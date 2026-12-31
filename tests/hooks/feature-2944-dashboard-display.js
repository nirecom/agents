"use strict";
// Tests: hooks/stop-verbatim-display-guard.js, bin/pm-dashboard
// Tags: TL2, scope:issue-specific, issue-2944, pm-dashboard, verbatim-display, stop-hook, regression
// #2944: three failures of the past, replayed with the real CLI's registration and the real Stop hook on a transcript:
//   #2337 the table was only in a tool result, #771 the model reworded a row, #2843 a check that was skipped said nothing.
// What the shared display mechanism does for every kind is tested in tests/hooks/feature-3382-display-*.js.
// TL3 gap (what this test does NOT catch): the transcript is written by the fixture, so a real session that prints the
//   table, and the order in which Claude Code flushes its transcript and runs the Stop hook, are not exercised.
// Closest-to-action mitigation: entries carry the fields and timestamps of recorded transcripts (verbatim-display-fixture).

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const D = require("../lib/pm-dashboard-fixture");

after(isolate());
const { V, KIND, row, table } = D;
const LAST = "The dashboard is above.";

// drawn(tag) -> {sid, body}: a PM session that ran the CLI through the Bash tool, the output in its tool result.
function drawn(tag) {
  const w = D.world(tag, {
    tables: [table("T", "#5000", [row(5001), row(5002, 5001)])],
    issues: { 5001: { title: "First work" }, 5002: { title: "Second work" } },
  });
  const id = V.call(w.sid, 'node "$AGENTS_MAIN_ROOT/bin/pm-dashboard"', { result: "none" });
  const r = w.run();
  assert.strictEqual(r.rc, 0, r.err);
  assert.strictEqual(r.display, "DISPLAY=registered", r.out);
  D.readBoard(r.body);
  V.push(w.sid, { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: r.out }] } });
  return { sid: w.sid, body: r.body };
}
const assertAsked = (r, body, label) => {
  assert.strictEqual(r.rc, 2, `${label}: ${r.err}`);
  assert.strictEqual(r.block, true, `${label}: ${r.out}`);
  assert.ok(r.reason.endsWith(`\n\n${body}`), `${label}: the table is handed over as it is: ${r.reason}`);
};
const assertPassed = (r, label) => assert.deepStrictEqual([r.rc, r.block], [0, false], `${label}: ${r.out}${r.err}`);

caseBegin("tool-result-only", "hooks/stop-verbatim-display-guard.js");
test("#2337 a dashboard that is only in the tool result is asked for, and passes once it is printed", () => {
  const { sid, body } = drawn("tool-result");
  V.say(sid, LAST);
  assertAsked(V.stop(sid, V.DISPLAY), body, "only in the tool result");
  V.say(sid, body);
  assertPassed(V.stop(sid, V.DISPLAY), "printed");
  assert.ok(V.readRegistry(sid, KIND).entries[0].shown_at, "recorded as shown");
});
caseEnd();

caseBegin("reworded-row", "hooks/stop-verbatim-display-guard.js");
test("#771 a dashboard with one row reworded is asked for again", () => {
  const { sid, body } = drawn("reworded");
  const reworded = body.replace("Second work", "Second task");
  assert.notStrictEqual(reworded, body);
  V.say(sid, reworded);
  assertAsked(V.stop(sid, V.DISPLAY), body, "one row reworded");
});
caseEnd();

caseBegin("skipped-check-speaks", "hooks/stop-verbatim-display-guard.js");
test("#2843 a check of the dashboard that was skipped names the kind and the reason on stderr", () => {
  const skipped = {
    "transcript-unreadable": (sid) => { fs.rmSync(V.transcriptPath(sid)); return {}; },
    "transcript-not-flushed": () => ({ input: { last_assistant_message: "A text the transcript does not hold yet." } }),
    "registry-unreadable": (sid) => { V.writeRegistry(sid, KIND, "{ not json"); return {}; },
  };
  for (const [reason, arrange] of Object.entries(skipped)) {
    const { sid } = drawn(`skipped-${reason}`);
    V.say(sid, LAST);
    const r = V.stop(sid, V.DISPLAY, arrange(sid));
    assertPassed(r, reason);
    const reasonLines = r.err.split(/\r?\n/).filter((l) => l.startsWith("[verbatim-display]"));
    assert.deepStrictEqual(reasonLines, [`[verbatim-display] ${KIND}: not checked (${reason})`], reason);
  }
});
caseEnd();
