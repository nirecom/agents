"use strict";
// Tests: hooks/pm-session/role.js, bin/lib/pm-state/cli.js, hooks/lib/session-name.js, hooks/user-prompt-submit-issue-title/title.js, hooks/user-prompt-submit-issue-title/target.js, hooks/session-start.js, hooks/pm-session/stale-name-notice.js
// Tags: TL2, scope:issue-specific, issue-3056, pm-level, pm-session, session-name, pm-role, unreadable-name
// #3056 p3 S3 / S4: the role (pml2 / pml1 / retired{level} / workflow) comes from the PM state alone; the name follows it on
// the session's next prompt (retired postfix, hand-made -obsolete left alone, the postfix gone on becoming a PM again,
// /clear renaming once), and the session that took or moved the role tells the user when old's name still shows an active head.
// TL3 gap: a real Claude Code host applying sessionTitle and copying the name over /clear is not exercised; title.run's
// return value is the name, and the transcript custom-title row stands for the name the app shows.
// Split: world.js isolates the process and holds the helpers; routes.js the 5 routes; *-cases.js the tests.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert");
require("./feature-3056-pm-role-name/world");
const RC = require("./feature-3056-pm-role-name/role-cases");
const NC = require("./feature-3056-pm-role-name/name-cases");
const SC = require("./feature-3056-pm-role-name/notice-cases");
const { ROUTES } = require("./feature-3056-pm-role-name/routes");

caseBegin("pm-role-routes-listed", "hooks/pm-session/stale-name-notice.js");
test("S4 the route table covers the 5 callers of the notice", () => {
  assert.deepStrictEqual(Object.keys(ROUTES).sort(), ["--from", "/clear", "demote", "promote loser", "remove"].sort());
});
caseEnd();

caseBegin("pm-role-from-state", "hooks/pm-session/role.js");
RC.roleOfFromState();
caseEnd();

caseBegin("pm-role-cli", "bin/lib/pm-state/cli.js");
RC.pmStateRole();
caseEnd();

caseBegin("pm-role-head-parser", "hooks/lib/session-name.js");
RC.headParser();
caseEnd();

caseBegin("pm-role-route-names", "hooks/user-prompt-submit-issue-title/target.js");
NC.routeNames();
NC.reattach();
caseEnd();

caseBegin("pm-role-no-pm-retired-head", "hooks/user-prompt-submit-issue-title/target.js");
NC.pmless();
caseEnd();

caseBegin("pm-role-clear-rename", "hooks/session-start.js");
NC.clearRename();
caseEnd();

caseBegin("pm-role-stale-name-notice", "hooks/pm-session/stale-name-notice.js");
SC.noticeFor();
caseEnd();

caseBegin("pm-role-route-notices", "hooks/user-prompt-submit-issue-title/title.js");
SC.routeNotices();
caseEnd();

caseBegin("pm-role-unreadable-name-notice", "hooks/pm-session/stale-name-notice.js");
SC.noticeForUnreadable();
caseEnd();

caseBegin("pm-role-route-unreadable-notices", "hooks/user-prompt-submit-issue-title/title.js");
SC.routeUnreadable();
caseEnd();
