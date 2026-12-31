// Tests: hooks/user-prompt-submit-issue-title/pending-name.js, hooks/user-prompt-submit-issue-title/record.js, hooks/user-prompt-submit-issue-title/publish-name.js, hooks/user-prompt-submit-issue-title/title.js, hooks/user-prompt-submit-issue-title/title-judge.js
// Tags: TL2, scope:issue-specific, issue-3396, session-title, session-name, user-prompt-submit, pm-session, session-wait
// #3396: a name recorded in <sid>.control/issue-title-pending.json, given by the hook on the next prompt a person sends.
// Dispatch only; the parts live in feature-3396-pending-name/. The record is written here in the shape the CLIs write.
"use strict";
// TL3 gap (what this test does NOT catch):
// - the title a terminal, the Claude app or `claude agents` shows after the hook's output
// - when Claude Code writes the custom-title row, relative to the hook's next run
// - an LLM that does not run the command the note asks for
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pending-name-3396-"));
const F = require("./feat-user-prompt-submit-issue-title/fixtures.js").makeFixtures(tmp);
const W = require("./feature-3326-session-title/world.js").makeWorld(F, tmp);
after(() => { W.restore(); F.restoreEnv(); fs.rmSync(tmp, { recursive: true, force: true }); restore(); });

const apply = require("./feature-3396-pending-name/apply-cases.js");
const drop = require("./feature-3396-pending-name/drop-cases.js");

caseBegin("pending-summary-is-given", "hooks/user-prompt-submit-issue-title/pending-name.js");
apply.summary(W);
caseEnd();

caseBegin("pending-user-name-survives-hook-names", "hooks/user-prompt-submit-issue-title/title-judge.js");
apply.userName(W);
caseEnd();

caseBegin("pending-name-is-given-until-it-shows", "hooks/user-prompt-submit-issue-title/title.js");
apply.redelivery(W);
caseEnd();

caseBegin("pending-name-and-failed-writes", "hooks/user-prompt-submit-issue-title/publish-name.js");
apply.failedWrites(W);
caseEnd();

caseBegin("pending-name-of-a-tool-run", "hooks/user-prompt-submit-issue-title/pending-name.js");
apply.toolRun(W);
caseEnd();

caseBegin("pending-name-is-dropped", "hooks/user-prompt-submit-issue-title/pending-name.js");
drop.dropped(W);
caseEnd();

caseBegin("pending-noted-name", "hooks/user-prompt-submit-issue-title/pending-name.js");
drop.noted(W);
caseEnd();

caseBegin("pending-record-broken-or-old", "hooks/user-prompt-submit-issue-title/record.js");
drop.broken(W);
caseEnd();
