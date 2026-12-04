#!/usr/bin/env node
"use strict";
// Tests: skills/_shared/pm-pre-pr-contact.md
// Tags: TL2, scope:issue-specific, skills, pm-session, pm-review, dup-group-keep:time-hard-limit, issue-3168, issue-3205, issue-3222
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
test("3222 T3: PPC-2 matches the ListAgents name by PM_NAME_PREFIX_RE and the ` sid-` suffix of the owner's session_id, not by an issue number", () => {
  const s = ppc(2);
  assert.ok(s, "no ## PPC-2 section");
  assert.match(s, /PM_NAME_PREFIX_RE/, s);
  assert.match(s, /` sid-`/, s);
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
