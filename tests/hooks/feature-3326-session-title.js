// Tests: hooks/user-prompt-submit-issue-title/title.js, hooks/user-prompt-submit-issue-title/title-judge.js, hooks/user-prompt-submit-issue-title/title-check.js, hooks/user-prompt-submit-issue-title/publish-name.js, hooks/user-prompt-submit-issue-title/rename-log.js, hooks/user-prompt-submit-issue-title/custom-title.js, hooks/user-prompt-submit-issue-title/record.js, hooks/user-prompt-submit-issue-title/wait-name.js, hooks/user-prompt-submit-issue-title/user-name.js, hooks/user-prompt-submit-issue-title/pm-candidate.js, hooks/user-prompt-submit-issue-title/rename-means.js, hooks/user-prompt-submit-issue-title/rename-note.js, hooks/lib/session-name.js, hooks/lib/claude-sessions.js, hooks/lib/output-sanitize.js, bin/session-name, hooks/user-prompt-submit-issue-title/composed-names.js
// Tags: TL2, scope:issue-specific, issue-3326, issue-3396, session-title, session-name, user-prompt-submit, pm-session, session-wait
// #3326: whose the current session title is (hook, LLM or user), what the hook names the session, and the note that asks
// the LLM to run renameSession. Asserted on respond()'s {title, context}, the record files and one hook process.
// Dispatch only; the parts live in feature-3326-session-title/. The env pins are in its world.js.
"use strict";
// TL3 gap (what this test does NOT catch):
// - an LLM that does not follow the note, or runs renameSession with other values
// - the title VS Code and the Claude app show after the hook's output and after renameSession
// - the values of CLAUDE_CODE_ENTRYPOINT and CLAUDE_CODE_SESSION_ATTENDED that reach the registered hook
// - when Claude Code writes the custom-title rows, relative to the hook's next run
// - the name of a real `claude --bg --name` session, and its transcript at the first prompt
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "session-title-3326-"));
const F = require("./feat-user-prompt-submit-issue-title/fixtures.js").makeFixtures(tmp);
const W = require("./feature-3326-session-title/world.js").makeWorld(F, tmp);
after(() => { W.restore(); F.restoreEnv(); fs.rmSync(tmp, { recursive: true, force: true }); restore(); });

const judge = require("./feature-3326-session-title/judge-cases.js");
const rename = require("./feature-3326-session-title/rename-cases.js");
const shape = require("./feature-3326-session-title/shape-cases.js");
const note = require("./feature-3326-session-title/note-cases.js");
const start = require("./feature-3326-session-title/start-cases.js");
const noteText = require("./feature-3326-session-title/note-text-check.js");
const check = require("./feature-3326-session-title/check-cases.js");
const review = require("./feature-3326-session-title/review-cases.js");
const decorate = require("./feature-3326-session-title/decorate-cases.js");
const entry = require("./feature-3326-session-title/entry-cases.js");
const body = require("./feature-3326-session-title/body-cases.js");
const means = require("./feature-3326-session-title/means-cases.js");
const spawnNames = require("./feature-3326-session-title/spawn-name-cases.js");
const composed = require("./feature-3326-session-title/composed-cases.js");
const composedUser = require("./feature-3326-session-title/composed-user-cases.js");

caseBegin("title-judge-order", "hooks/user-prompt-submit-issue-title/title-judge.js");
judge.order(W);
caseEnd();

caseBegin("title-judge-replacement", "hooks/user-prompt-submit-issue-title/record.js");
judge.replacement(W);
caseEnd();

caseBegin("title-judge-user-base", "hooks/user-prompt-submit-issue-title/user-name.js");
judge.userBase(W);
caseEnd();

caseBegin("title-rename-log", "hooks/user-prompt-submit-issue-title/rename-log.js");
rename.log(W);
caseEnd();

caseBegin("title-rename-binding", "hooks/user-prompt-submit-issue-title/custom-title.js");
rename.binding(W);
caseEnd();

caseBegin("title-pm-rename", "hooks/user-prompt-submit-issue-title/pm-candidate.js");
rename.pmRename(W);
caseEnd();

caseBegin("title-wait-base", "hooks/user-prompt-submit-issue-title/wait-name.js");
shape.waitCases(W);
caseEnd();

caseBegin("title-length", "hooks/lib/session-name.js");
shape.lengthCases(W);
caseEnd();

caseBegin("title-one-line", "hooks/lib/session-name.js");
shape.oneLineCases(W);
caseEnd();

caseBegin("title-launch-name", "hooks/user-prompt-submit-issue-title/title.js");
start.launchName(W);
caseEnd();

caseBegin("title-rename-capable", "hooks/user-prompt-submit-issue-title/rename-means.js");
note.capable(W);
caseEnd();

caseBegin("title-rename-note", "hooks/user-prompt-submit-issue-title/rename-note.js");
note.notes(W);
caseEnd();

caseBegin("title-resume-deferral", "hooks/user-prompt-submit-issue-title/title.js");
start.deferral(W);
caseEnd();

caseBegin("title-clear-copy", "hooks/user-prompt-submit-issue-title/title-judge.js");
start.clearCopy(W);
caseEnd();

caseBegin("title-note-text-self-check", "hooks/user-prompt-submit-issue-title/rename-note.js");
noteText.selfCheck();
caseEnd();

caseBegin("title-check-shapes", "hooks/lib/output-sanitize.js");
check.shapes(W);
caseEnd();

caseBegin("title-check-ordinary-summary-stays", "hooks/user-prompt-submit-issue-title/title-check.js");
check.ordinary(W);
caseEnd();

caseBegin("title-check-user-rename-is-never-checked", "hooks/user-prompt-submit-issue-title/title-check.js");
check.exits(W);
caseEnd();

caseBegin("title-check-note-is-not-repeated", "hooks/user-prompt-submit-issue-title/rename-note.js");
check.noteOnce(W);
caseEnd();

caseBegin("title-check-exempt", "hooks/user-prompt-submit-issue-title/title-check.js");
check.exempt(W);
caseEnd();

caseBegin("title-check-restores", "hooks/user-prompt-submit-issue-title/title-judge.js");
check.restores(W);
caseEnd();

caseBegin("title-boundary", "hooks/user-prompt-submit-issue-title/title-judge.js");
review.boundary(W);
caseEnd();

caseBegin("title-rename-record", "hooks/user-prompt-submit-issue-title/rename-log.js");
review.renameRecord(W);
caseEnd();

caseBegin("title-resume-deferral-incapable", "hooks/user-prompt-submit-issue-title/title.js");
review.deferral(W);
caseEnd();

caseBegin("title-clear-copy-first-prompt", "hooks/user-prompt-submit-issue-title/publish-name.js");
review.clearCopy(W);
caseEnd();

caseBegin("title-cache-saved", "hooks/user-prompt-submit-issue-title/custom-title.js");
review.cache(W);
caseEnd();

caseBegin("title-wait-decoration-form", "hooks/user-prompt-submit-issue-title/wait-name.js");
decorate.inState(W);
decorate.form();
caseEnd();

caseBegin("title-sessions-entries", "hooks/lib/claude-sessions.js");
entry.entries(W);
caseEnd();

caseBegin("title-pm-name-body", "hooks/user-prompt-submit-issue-title/pm-candidate.js");
body.body(W);
caseEnd();

caseBegin("title-note-by-record-command", "hooks/user-prompt-submit-issue-title/rename-note.js");
means.notes(W);
caseEnd();

caseBegin("title-resume-deferral-every-means", "hooks/user-prompt-submit-issue-title/title.js");
means.deferral(W);
caseEnd();

caseBegin("title-origin-of-a-blind-tool-run", "hooks/user-prompt-submit-issue-title/title-judge.js");
means.origins(W);
caseEnd();

caseBegin("title-spawn-launch-name", "hooks/user-prompt-submit-issue-title/title-judge.js");
spawnNames.spawnName(W);
caseEnd();

caseBegin("title-composed-name-set-again", "hooks/user-prompt-submit-issue-title/title-judge.js");
composed.hookNames(W);
caseEnd();

caseBegin("title-composed-name-not-the-users", "hooks/user-prompt-submit-issue-title/title-judge.js");
composedUser.userNames(W);
caseEnd();

caseBegin("title-composed-cli-record-unusable", "hooks/user-prompt-submit-issue-title/title.js");
composedUser.cliRecord(W);
caseEnd();
