#!/usr/bin/env node
"use strict";
// Tests: skills/_shared/pm-pre-pr-contact.md
// Tags: TL2, scope:issue-specific, skills, pm-session, pm-review, dup-group-keep:time-hard-limit, issue-3168, issue-3205, issue-3222, issue-3225
// The contact with the PM: which PM is contacted, and how the PM documents state the round cap.
// #3331: the steps themselves are printed by `bin/procedure-steps pm-pre-pr-contact`; its tests own them.
// A file of its own: tests/hooks/feature-3019-pm-instructions.js, which also reads this md, is over its time budget.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
after(() => { restore(); });
const { P, runCli, brief } = require("../bin/feature-3118-pm-destination/ctx");

const ROOT = path.resolve(__dirname, "..", "..");
const CONTACT_MD = path.join(ROOT, "skills", "_shared", "pm-pre-pr-contact.md");
const read = (f) => fs.readFileSync(f, "utf8");

// #3222 (#3205 Step 13): the PM to contact comes from the owners of closes_issues, looked up at each contact;
// a received role=pm header and session-progress.md are no longer inputs, and check-header is gone.
caseBegin("3222-contact-target-from-owner", "skills/_shared/pm-pre-pr-contact.md");
test("3222 T1: no Recording-the-PM section, no check-header, no session-progress record, no header-mismatch dialog", () => {
  const md = read(CONTACT_MD);
  assert.doesNotMatch(md, /^#+ Recording the PM/m);
  assert.doesNotMatch(md, /check-header/);
  assert.doesNotMatch(md, /session-progress/);
  assert.doesNotMatch(md, /header-mismatch/);
});
// #3118: the contact branches on the exit code and key lines of bin/pm-destination, so its contract is what is pinned here.
test("3118 T2: what the contact branches on: nobody -> none, one PM -> its session, several -> ask, then the shown argument answers", () => {
  const F = P.make(process.env.WORKFLOW_PLANS_DIR);
  const cli = (sid, ...args) => runCli(["--session", sid, ...args]);
  const [A, B] = [F.pm("PM-alpha"), F.pm("PM-beta")];
  F.setOwners({ 3901: null, 3902: A, 3903: B });
  const none = cli(F.target([3901]));
  assert.deepStrictEqual([none.code, none.keys.DESTINATION, none.keys.PM_SESSION_ID], [0, "none", ""], brief(none));
  const one = cli(F.target([3902]));
  assert.deepStrictEqual([one.code, one.keys.DESTINATION, one.keys.PM_SESSION_ID], [0, "pm", A.session_id], brief(one));
  const sid = F.target([3902, 3903]);
  const ask = cli(sid);
  assert.deepStrictEqual([ask.code, ask.keys.DESTINATION, ask.keys.REASON, ask.cands.length], [3, "ask", "several-assigned-pms", 2], brief(ask));
  const chosen = ask.cands.find((c) => c[2] === "PM-beta")[3].split(" ");
  assert.strictEqual(cli(sid, ...chosen).keys.PM_SESSION_ID, B.session_id);
  const next = cli(sid);
  assert.deepStrictEqual([next.code, next.keys.PM_SESSION_ID], [0, B.session_id], `the next contact is not asked: ${brief(next)}`);
});
caseEnd();

// #3225 decision 13: the PM documents of the round cap, which counts only the rounds not ended by the PM's OK.
const TOTAL_OF_2 = /total of 2|2 rounds in total|cap of 2 in total|2 in total/i;
caseBegin("3225-cap-reached-dialog-shows-cap-count-and-round", "skills/_shared/pm-review-dialogs.md");
test("3225 pm-review-dialogs.md: cap-reached shows the rounds counted toward the cap and the current round as separate items", () => {
  // The unit is the dialog's bullet plus its indented sub-bullets.
  const item = read(path.join(ROOT, "skills", "_shared", "pm-review-dialogs.md")).split(/\r?\n(?=\S|$)/).find((l) => l.includes("pm-review.cap-reached")) || "";
  assert.ok(item, "the cap-reached dialog item is present");
  const counted = item.search(/(non-OK|counted)[^.;]*rounds?|rounds?[^.;]*(counted|toward the cap)/i);
  const current = item.search(/current round/i);
  assert.ok(counted >= 0, `names the rounds counted toward the cap: ${item}`);
  assert.ok(current >= 0, `names the current round number: ${item}`);
  assert.notStrictEqual(counted, current, `two separate items: ${item}`);
  assert.doesNotMatch(item, TOTAL_OF_2, item);
});
caseEnd();

caseBegin("3225-cross-session-messaging-cap-and-gate", "docs/architecture/cross-session-messaging.md");
test("3225 cross-session-messaging.md: no 'cap of 2 in total', and the USER_VERIFIED gate accepts a same-content HEAD", () => {
  const doc = read(path.join(ROOT, "docs", "architecture", "cross-session-messaging.md"));
  const bullets = doc.split(/\r?\n(?=- )/);
  const review = bullets.find((b) => b.includes("pm-review-review-rounds.jsonl")) || "";
  assert.ok(review, "the pm-review round bullet is present");
  assert.doesNotMatch(review, TOTAL_OF_2, review);
  assert.ok(/\bOK\b/.test(review) && /not count|exclud|except/i.test(review), `the cap excludes the rounds ended by OK: ${review}`);
  const gate = bullets.find((b) => b.includes("hooks/workflow-gate/user-verified-pm-review.js")) || "";
  assert.ok(gate, "the user-verified gate bullet is present");
  assert.match(gate, /same-content HEAD/, gate);
});
caseEnd();
