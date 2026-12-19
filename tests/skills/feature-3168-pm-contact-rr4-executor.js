#!/usr/bin/env node
"use strict";
// Tests: skills/_shared/pm-pre-pr-contact.md
// Tags: TL2, scope:issue-specific, skills, pm-session, pm-review, dup-group-keep:time-hard-limit, issue-3168, issue-3205, issue-3222, issue-3225
// #3168: RR-4's conventional-audit choice says who does what. The model runs the echo via Bash and the user only
// approves it in the permission dialog; no RR-4 wording hands the echo to the user to run.
// A file of its own: tests/hooks/feature-3019-pm-instructions.js, which also reads this md, is over its time budget.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");

const ROOT = path.resolve(__dirname, "..", "..");
const CONTACT_MD = path.join(ROOT, "skills", "_shared", "pm-pre-pr-contact.md");
const read = (f) => fs.readFileSync(f, "utf8");
// section(text, re) -> from the heading matching re up to the next heading of the same or a higher level.
function section(text, re) {
  const lines = String(text).split(/\r?\n/);
  const i = lines.findIndex((l) => re.test(l));
  if (i < 0) return null;
  const level = /^#+/.exec(lines[i])[0].length;
  const end = lines.findIndex((l, j) => j > i && /^#+ /.test(l) && /^#+/.exec(l)[0].length <= level);
  return lines.slice(i, end < 0 ? lines.length : end).join("\n");
}
const USER_RUNS_ECHO = /(ask|tell|have) the user to (run|execute|type|paste)|the user (runs|should run|must run|types|pastes)|user to run (the )?`?echo/i;
// rr4Lines() -> the lines of the RR-4 bullet of `## Review request: no answer and findings`, up to the next RR bullet.
function rr4Lines() {
  const sec = section(read(CONTACT_MD), /^## Review request: no answer and findings\s*$/) || "";
  const lines = sec.split(/\r?\n/);
  const i = lines.findIndex((l) => /\*\*RR-4\.\*\*/.test(l));
  const j = lines.findIndex((l, k) => k > i && /^- \*\*RR-\d+\.\*\*/.test(l));
  return i < 0 ? [] : lines.slice(i, j < 0 ? lines.length : j);
}

caseBegin("3168-contact-rr4-model-runs-echo", "skills/_shared/pm-pre-pr-contact.md");
test("3168 C3: RR-4's conventional-audit choice has the model run the echo via Bash and the user approve it in the permission dialog", () => {
  const lines = rr4Lines();
  assert.ok(lines.length > 0, "no RR-4 bullet in ## Review request: no answer and findings");
  const conv = lines.find((l) => /WORKFLOW_CONVENTIONAL_AUDIT_CHOSEN/.test(l));
  assert.ok(conv, `RR-4 has no conventional-audit line: ${lines.join("\n")}`);
  assert.match(conv, /run `echo "<<WORKFLOW_CONVENTIONAL_AUDIT_CHOSEN: [^`]*>>"` via Bash/, conv);
  assert.match(conv, /the user approves it in the permission dialog/, conv);
});
test("3168 C3: no RR-4 line tells the user to run the echo", () => {
  const lines = rr4Lines();
  assert.ok(lines.length > 0, "no RR-4 bullet");
  for (const l of lines) assert.doesNotMatch(l, USER_RUNS_ECHO, l);
  // The guard regex itself rejects the wording #3168 removed, so the negative check is not vacuous.
  assert.match('ask the user to run `echo "<<WORKFLOW_CONVENTIONAL_AUDIT_CHOSEN: outline r>>"` in the permission dialog', USER_RUNS_ECHO);
  assert.match("the user runs the echo", USER_RUNS_ECHO);
});
caseEnd();

// #3222 (#3205 Step 13): the PM to contact comes from `bin/pm-state owner` of closes_issues, run at each contact;
// a received role=pm header and session-progress.md are no longer inputs, and check-header is gone.
const ppc = (n) => section(read(CONTACT_MD), new RegExp(`^## PPC-${n}\\.`)) || "";
caseBegin("3222-contact-target-from-owner", "skills/_shared/pm-pre-pr-contact.md");
test("3222 T1: no Recording-the-PM section, no check-header, no session-progress record, no header-mismatch dialog", () => {
  const md = read(CONTACT_MD);
  assert.doesNotMatch(md, /^#+ Recording the PM/m);
  assert.doesNotMatch(md, /check-header/);
  assert.doesNotMatch(md, /session-progress/);
  assert.doesNotMatch(md, /header-mismatch/);
});
test("3222 T2: PPC-1 runs pm-state owner --issue and branches on its result (CP-2, one PM, else ask with owner-unresolved)", () => {
  const s = ppc(1);
  assert.ok(s, "no ## PPC-1 section");
  assert.match(s, /bin\/pm-state"? owner --issue/, s);
  assert.match(s, /CP-2/, s);
  assert.match(s, /pm:\s*null/, s);
  assert.match(s, /`owners`/, s);
  assert.match(s, /stderr/, s);
  assert.match(s, /pm-pre-pr-contact\.owner-unresolved/, s);
  assert.doesNotMatch(s, /from-session|pm-issues/, s);
});
// #3056 p3 S3: PPC-2 judges the owner by `bin/pm-state role` (find-peer only for pml1/pml2); the name prefix rule is gone.
test("3222 T3: PPC-2 asks bin/pm-state role for the owner's session_id and drops the name prefix rule, not by an issue number", () => {
  const s = ppc(2);
  assert.ok(s, "no ## PPC-2 section");
  assert.match(s, /pm-state"? role/, s);
  assert.match(s, /pml1/, s);
  assert.match(s, /pml2/, s);
  assert.doesNotMatch(s, /PM_NAME_PREFIX_RE/, s);
  assert.match(s, /session_id/, s);
  assert.match(s, /pm-pre-pr-contact\.pm-missing/, s);
  assert.doesNotMatch(s, /first number|from-session|pm-issues/, s);
});
test("3222 T4: PPC-2 judges presence by bin/find-peer --session <owner session_id> --agents-file, and asks pm-missing only on REASON=not-in-list", () => {
  const s = ppc(2);
  assert.ok(s, "no ## PPC-2 section");
  assert.match(s, /bin\/find-peer"? --session <owner session_id> --agents-file/, s);
  const ask = s.split(/\r?\n/).filter((l) => /pm-pre-pr-contact\.pm-missing/.test(l));
  assert.strictEqual(ask.length, 1, `pm-missing must be asked from one line: ${ask.join("\n")}`);
  assert.match(ask[0], /^- Only when .*`REASON=not-in-list`/, ask[0]);
  // Every other REASON stops and reports; it does not reach the pm-missing question.
  assert.match(s, /on any other `REASON` stop and report/, s);
});
caseEnd();

// #3225 decisions 12-13: RR-6 says what to do when HEAD changes after the PM's OK (re-issue the sentinel first, request
// a new round from RR-2 only when the gate blocks), and its cap counts only the rounds not ended by the PM's OK.
function rrLines(n) {
  const sec = section(read(CONTACT_MD), /^## Review request: no answer and findings\s*$/) || "";
  const lines = sec.split(/\r?\n/);
  const i = lines.findIndex((l) => new RegExp(`\\*\\*RR-${n}\\.\\*\\*`).test(l));
  const j = lines.findIndex((l, k) => k > i && /^- \*\*RR-\d+\.\*\*/.test(l));
  return i < 0 ? [] : lines.slice(i, j < 0 ? lines.length : j);
}
const sentences = (text) => text.split(/(?<=[.;])\s+/);
caseBegin("3225-contact-rr6-change-after-ok", "skills/_shared/pm-pre-pr-contact.md");
test("3225: RR-6 has HEAD changed after the PM's OK re-issue the sentinel first, then request a new round from RR-2 if blocked", () => {
  const text = rrLines(6).join(" ");
  assert.ok(text, "no RR-6 bullet");
  const s = sentences(text).filter((x) => /\bOK\b/.test(x) && /HEAD/.test(x));
  assert.ok(s.length > 0, `RR-6 covers HEAD changing after the PM's OK: ${text}`);
  const at = (re) => text.search(re);
  const reissue = at(/(re-?issue|issue .* again)[^.]*(sentinel|WORKFLOW_USER_VERIFIED)|(sentinel|WORKFLOW_USER_VERIFIED)[^.]*again/i);
  assert.ok(reissue >= 0, `RR-6 says to re-issue the sentinel: ${text}`);
  const blocked = text.slice(reissue).search(/block[^.;]*RR-2|RR-2[^.;]*block/i);
  assert.ok(blocked >= 0, `after the re-issue, a block leads to a new round from RR-2: ${text}`);
});
test("3225: RR-6's cap counts only the rounds not ended by the PM's OK", () => {
  const text = rrLines(6).join(" ");
  assert.ok(/\bcap\b/i.test(text), `RR-6 names the cap: ${text}`);
  assert.match(text, /non-OK rounds?|rounds? (that )?(did not|didn't) end (with|in|by) (an |the (PM's )?)?OK|not (counting|count) (the )?rounds? (ended|that ended) (with|in|by) (an |the (PM's )?)?OK|exclud\w* (the )?rounds? (ended|that ended) (with|in|by)/i, text);
});
caseEnd();

// #3225 decision 13, the other PM documents of the same cap. No test file lists these two in its Tests line,
// so they ride here with the RR-6 contract they mirror.
const TOTAL_OF_2 = /total of 2|2 rounds in total|cap of 2 in total|2 in total/i;
caseBegin("3225-cap-reached-dialog-shows-cap-count-and-round", "skills/_shared/pm-review-dialogs.md");
test("3225 pm-review-dialogs.md: cap-reached shows the rounds counted toward the cap and the current round as separate items", () => {
  const line = read(path.join(ROOT, "skills", "_shared", "pm-review-dialogs.md")).split(/\r?\n/).find((l) => l.includes("pm-review.cap-reached")) || "";
  assert.ok(line, "the cap-reached dialog line is present");
  const counted = line.search(/(non-OK|counted)[^.;]*rounds?|rounds?[^.;]*(counted|toward the cap)/i);
  const current = line.search(/current round/i);
  assert.ok(counted >= 0, `names the rounds counted toward the cap: ${line}`);
  assert.ok(current >= 0, `names the current round number: ${line}`);
  assert.notStrictEqual(counted, current, `two separate items: ${line}`);
  assert.doesNotMatch(line, TOTAL_OF_2, line);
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
