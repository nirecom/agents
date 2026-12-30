"use strict";
// Tests: bin/lib/pm-notify/pr-state.js, bin/lib/pm-notify/common.js, bin/lib/pm-notify/record.js, bin/lib/pm-notify/next.js, bin/lib/pm-notify/close.js, bin/lib/pm-notify/inbox.js, bin/lib/pm-notify/cli.js, bin/lib/forge-issue-links.js
// Tags: TL2, scope:issue-specific, pm-session, pm-notify, issue-2944
// #2944: a notification carries its PR and a summary, a merge note is judged by the state of its PR and not by the
// issue, and a direct send and the mailbox show the same body. The cases live in ./feature-2944-pm-notify-pr/.
// TL3 gap (what this test does NOT catch):
// - the agent that walks the skill: passing PR_URL on and sending the printed body unchanged through SendMessage;
// - a real pull request state read from GitHub (the fake gh answers the GraphQL query).
const { test, after } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
after(() => { restore(); });
const T = require("./feature-2944-pm-notify-pr/fixture");
const prState = require("./feature-2944-pm-notify-pr/pr-state-cases");
const rec = require("./feature-2944-pm-notify-pr/record-cases");
const send = require("./feature-2944-pm-notify-pr/send-cases");

caseBegin("parse-pr-ref", "bin/lib/pm-notify/pr-state.js");
prState.parsePr();
caseEnd();

caseBegin("pr-states-from-the-forge", "bin/lib/pm-notify/pr-state.js");
prState.prStates();
caseEnd();

caseBegin("batched-graphql-pull-request-option", "bin/lib/forge-issue-links.js");
prState.links();
caseEnd();

caseBegin("record-reuse-by-pr", "bin/lib/pm-notify/record.js");
rec.reuse();
caseEnd();

caseBegin("session-close-summary", "bin/lib/pm-notify/record.js");
rec.summary();
caseEnd();

caseBegin("next-judges-merge-by-pr", "bin/lib/pm-notify/next.js");
send.nextTable();
caseEnd();

caseBegin("close-judges-merge-by-pr", "bin/lib/pm-notify/close.js");
send.closeTable();
caseEnd();

caseBegin("same-body-in-next-and-inbox", "bin/lib/pm-notify/inbox.js");
send.carried();
caseEnd();

caseBegin("entries-without-pr-or-summary", "bin/lib/pm-notify/common.js");
send.oldEntries();
caseEnd();

caseBegin("merge-paths-leave-one-record", "bin/lib/pm-notify/record.js");
send.paths();
caseEnd();

caseBegin("cli-merge-note-end-to-end", "bin/lib/pm-notify/cli.js");
test("bin/pm-notify record --pr then next prints PR= and the message body", () => {
  T.forge({ issues: { "o/r#190": "OPEN" }, prs: { "o/r#5": "MERGED" } });
  T.pmFor(190);
  const s = T.wf();
  const id = T.ok(T.X.notify(["record", "--point", "merge", "--issue", "#190", "--pr", "o/r#5"], { sid: s })).kv.ID;
  const r = T.ok(T.X.notify(["next"], { sid: s }));
  assert.deepStrictEqual([r.kv.ID, r.kv.PR], [id, "o/r#5"], T.brief(r));
  assert.match(T.bodyOf(r).join("\n"), /o\/r#190/);
});
caseEnd();
