"use strict";
// tests/hooks/feat-user-prompt-submit-issue-title-user-name.js
// Tests: hooks/user-prompt-submit-issue-title/title.js, hooks/user-prompt-submit-issue-title/user-name.js, hooks/pm-session/clear-handover.js
// Tags: TL2, scope:common, user-prompt-submit, session-title, pm-session, issue-3283
// #3283: a PM / retired session keeps the user's /rename. The hook judges the custom-title against its own record per
// session and gives a retiring user name the retired head once. Dispatcher only (Pattern A): cases live in
// ./feat-user-prompt-submit-issue-title/user-name-cases.js on the fixtures of ./feat-user-prompt-submit-issue-title/.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// TL3 gap: the order in which a real Claude Code client writes the custom-title row of an emitted name (before the
// next user row) is not observed; the transcript rows are written by the fixture.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via
// bin/check-verification-gate.sh category: hook-registration.

const restore = isolate();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "issue-title-user-name-"));
const DIR = path.join(__dirname, "feat-user-prompt-submit-issue-title");
const { makeFixtures } = require(path.join(DIR, "fixtures.js"));
const cases = require(path.join(DIR, "user-name-cases.js"));
const F = makeFixtures(tmp);
after(() => { F.restoreEnv(); fs.rmSync(tmp, { recursive: true, force: true }); restore(); });

caseBegin("UN1-UN3 an active PM keeps the user's /rename; the candidate typed back is the exit", "hooks/user-prompt-submit-issue-title/title.js");
cases.activeUserName(F);
caseEnd();

caseBegin("UN4-UN9 a retiring PM puts the retired head on the user's name, once", "hooks/user-prompt-submit-issue-title/user-name.js");
cases.retiredUserName(F);
caseEnd();

caseBegin("UN10-UN12, UN14 the hook's own name retires once; a failed shared write marks nothing", "hooks/user-prompt-submit-issue-title/title.js");
cases.retiredOnce(F);
caseEnd();

caseBegin("UN13 a /clear hand-over without a resume mark does not take the copied name for the user's", "hooks/pm-session/clear-handover.js");
cases.clearHandover(F);
caseEnd();
