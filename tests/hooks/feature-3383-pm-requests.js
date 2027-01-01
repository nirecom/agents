"use strict";
// PM commands leave a request that a separate process turns into the repo primary host record and the timer (#3383).
// Tests: bin/lib/cron-jobs/requests.js, hooks/lib/cron-jobs/enqueue.js, hooks/pm-session/writer.js, hooks/pm-session/host-requests.js, hooks/pm-session/schema.js, hooks/pm-session/inherit.js, hooks/session-start/cron-jobs-requests.js, hooks/session-start-followup.js
// Tags: TL2, cron-jobs, pm-session, session-start, issue-3383, scope:issue-specific
// TL3 gap (what this test does NOT catch):
// - a detached process that outlives the hook in a live session, and the OS scheduler it registers with
// - two PCs pushing the record to a real origin (the push itself: tests/bin/feature-3383-primary-host.js)
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");

const restore = isolate();
const commands = require("./feature-3383-pm-requests/command-cases");
const hostRequests = require("./feature-3383-pm-requests/host-request-cases");
const pending = require("./feature-3383-pm-requests/pending-cases");
const requests = require("./feature-3383-pm-requests/process-cases");
const guards = require("./feature-3383-pm-requests/guard-cases");
const conflicts = require("./feature-3383-pm-requests/conflict-cases");
const session = require("./feature-3383-pm-requests/session-cases");

after(restore);

caseBegin("pm-init", "hooks/pm-session/writer.js");
commands.initCases();
caseEnd();

caseBegin("pm-promote", "hooks/pm-session/writer.js");
commands.promoteCases();
caseEnd();

caseBegin("pm-remove-and-quiet-commands", "hooks/pm-session/writer.js");
commands.removeCases();
caseEnd();

caseBegin("refused-stopped-unwritable-unstarted", "hooks/pm-session/writer.js");
commands.failureCases();
caseEnd();

caseBegin("repo-the-command-names", "hooks/pm-session/host-requests.js");
hostRequests.repoCases();
caseEnd();

caseBegin("line-about-the-request", "hooks/pm-session/host-requests.js");
hostRequests.lineCases();
caseEnd();

caseBegin("failing-step-never-fails-the-command", "hooks/pm-session/host-requests.js");
hostRequests.stepFailureCases();
caseEnd();

caseBegin("repo-field-in-the-record", "hooks/pm-session/schema.js");
commands.schemaCases();
caseEnd();

caseBegin("repo-carried-to-the-next-generation", "hooks/pm-session/inherit.js");
commands.recordCases();
caseEnd();

caseBegin("request-files", "hooks/lib/cron-jobs/enqueue.js");
pending.enqueueCases();
caseEnd();

caseBegin("pending-notice", "hooks/lib/cron-jobs/enqueue.js");
pending.noticeCases();
caseEnd();

caseBegin("command-stopped-half-way", "hooks/lib/cron-jobs/enqueue.js");
pending.stopCases();
caseEnd();

caseBegin("taking-the-charge", "bin/lib/cron-jobs/requests.js");
requests.chargeCases();
caseEnd();

caseBegin("giving-up-the-charge", "bin/lib/cron-jobs/requests.js");
requests.removeCases();
caseEnd();

caseBegin("failure-and-retry", "bin/lib/cron-jobs/requests.js");
requests.retryCases();
caseEnd();

caseBegin("push-lost-to-another-pc", "bin/lib/cron-jobs/requests.js");
conflicts.lostRaceCases();
caseEnd();

caseBegin("push-refused-record-unchanged", "bin/lib/cron-jobs/requests.js");
conflicts.refusedPushCases();
caseEnd();

caseBegin("uninstall-mark-and-unreadable-requests", "bin/lib/cron-jobs/requests.js");
guards.guardCases();
caseEnd();

caseBegin("session-start", "hooks/session-start/cron-jobs-requests.js");
session.sessionCases();
caseEnd();
