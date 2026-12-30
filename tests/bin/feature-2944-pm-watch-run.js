"use strict";
// Tests: bin/pm-watch, bin/lib/pm-watch/run.js
// Tags: TL2, scope:issue-specific, pm-session, pm-watch, session-wait, concurrency, issue-2944
// #2944: one `pm-watch run` from its registration to its end. Cases call main() on real state, sessions and
// transcript files; the clock, the sleep, the process probes and the forge are injected (tests/lib/pm-watch-fixture.js).
// TL3 gap (what this test does NOT catch):
// - the end of the background CLI waking the PM session's model
// - a real /clear, resume or restart of Claude Code while the CLI sleeps
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: ENV.
const { after, beforeEach } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const W = require("../lib/pm-watch-fixture");
const timing = require("./feature-2944-pm-watch-run/timing-cases");
const registration = require("./feature-2944-pm-watch-run/registration-cases");
const alert = require("./feature-2944-pm-watch-run/alert-cases");
const spawned = require("./feature-2944-pm-watch-run/spawn-cases");

after(() => W.cleanup());
beforeEach(() => W.fresh());

caseBegin("run-exit-codes", "bin/lib/pm-watch/run.js");
timing.exitCodes(W);
caseEnd();

caseBegin("run-waits-only-the-rest", "bin/lib/pm-watch/run.js");
timing.waits(W);
caseEnd();

caseBegin("run-read-failure-does-not-end-the-watch", "bin/lib/pm-watch/run.js");
timing.readFailure(W);
caseEnd();

caseBegin("run-one-registration-per-pm", "bin/lib/pm-watch/run.js");
registration.single(W);
caseEnd();

caseBegin("run-replaced-process-registration", "bin/lib/pm-watch/run.js");
registration.replaced(W);
caseEnd();

caseBegin("run-ended-causes", "bin/lib/pm-watch/run.js");
registration.endedCauses(W);
caseEnd();

caseBegin("run-alert-output", "bin/lib/pm-watch/run.js");
alert.output(W);
caseEnd();

caseBegin("run-marks-and-release-in-one-write", "bin/lib/pm-watch/run.js");
alert.oneWrite(W);
caseEnd();

caseBegin("run-notifies-once-across-restarts", "bin/lib/pm-watch/run.js");
alert.once(W);
caseEnd();

caseBegin("run-watches-only-its-running-sessions", "bin/lib/pm-watch/run.js");
alert.scope(W);
caseEnd();

caseBegin("pm-watch-entrypoint", "bin/pm-watch");
spawned.entrypoint(W);
caseEnd();
