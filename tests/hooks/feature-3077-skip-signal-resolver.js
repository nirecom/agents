#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-state/skip-signal-resolver.js
// Tags: TL2, workflow-state, skip-judgment, detail-skip, mtime, feature-3077, scope:issue-specific
// #3077 S13: hasValidSkipJudgment(sid, "detail") judges the detail-skip judgment against the
// outline.md, or against the intent.md when no outline.md exists; an outline.md written after the
// judgment is newer than it and invalidates it. The outline target still resolves intent.md only.
// Real state files and plan artifacts in a temp dir, with explicit mtimes.
// TL3 gap: the next-step / skip-gate callers that consume the verdict in a live session.

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const CWD = fs.mkdtempSync(path.join(os.tmpdir(), "f3077ssr-"));
const PREV_CWD = process.cwd();
process.chdir(CWD);
after(() => { process.chdir(PREV_CWD); restore(); fs.rmSync(CWD, { recursive: true, force: true }); });

const R = require("../../hooks/workflow-state/skip-signal-resolver");
const PLANS = process.env.WORKFLOW_PLANS_DIR;
const COND = { outline: { so_c1: true, so_c2: true }, detail: { sd_single_approach: true, sd_no_open_decision: true } };
let seq = 0;

// A fresh session with a recorded judgment for <target>; returns { sid, at } (at = recorded_at ms).
function judged(target, conditions = COND[target]) {
  const sid = `f3077-ssr-${++seq}`;
  R.recordSkipJudgment(sid, target, conditions, "jev");
  const sj = R.readSkipJudgment(sid, target);
  if (!sj) throw new Error(`fixture: no skip_judgment recorded for ${sid}/${target}`);
  return { sid, at: new Date(sj.recorded_at).getTime() };
}
// Writes <sid>-<kind>.md with an explicit mtime of <ms>.
function artifact(sid, kind, ms) {
  const p = path.join(PLANS, `${sid}-${kind}.md`);
  fs.writeFileSync(p, `# ${kind}\n`);
  fs.utimesSync(p, new Date(ms), new Date(ms));
  return p;
}
const MIN = 60 * 1000;

caseBegin("detail-judged-against-outline", "hooks/workflow-state/skip-signal-resolver.js");
test("detail, outline.md present and older than the judgment: valid", () => {
  const { sid, at } = judged("detail");
  artifact(sid, "outline", at - MIN);
  assert.equal(R.hasValidSkipJudgment(sid, "detail"), true);
});
test("detail, outline.md present and newer than the judgment: invalid", () => {
  const { sid, at } = judged("detail");
  artifact(sid, "outline", at + MIN);
  assert.equal(R.hasValidSkipJudgment(sid, "detail"), false);
});
test("detail, outline.md newer but intent.md older: the outline.md decides (invalid)", () => {
  const { sid, at } = judged("detail");
  artifact(sid, "intent", at - MIN);
  artifact(sid, "outline", at + MIN);
  assert.equal(R.hasValidSkipJudgment(sid, "detail"), false);
});
test("detail, outline.md mtime equal to recorded_at: valid (not newer)", () => {
  const { sid, at } = judged("detail");
  artifact(sid, "outline", at);
  assert.equal(R.hasValidSkipJudgment(sid, "detail"), true);
});
caseEnd();

caseBegin("detail-falls-back-to-intent", "hooks/workflow-state/skip-signal-resolver.js");
test("detail, no outline.md, intent.md older than the judgment: valid", () => {
  const { sid, at } = judged("detail");
  artifact(sid, "intent", at - MIN);
  assert.equal(R.hasValidSkipJudgment(sid, "detail"), true);
});
test("detail, no outline.md, intent.md newer than the judgment: invalid", () => {
  const { sid, at } = judged("detail");
  artifact(sid, "intent", at + MIN);
  assert.equal(R.hasValidSkipJudgment(sid, "detail"), false);
});
test("detail, judged on intent.md, then a newer outline.md appears: invalid", () => {
  const { sid, at } = judged("detail");
  artifact(sid, "intent", at - MIN);
  assert.equal(R.hasValidSkipJudgment(sid, "detail"), true, "control: valid before the outline.md exists");
  artifact(sid, "outline", at + MIN);
  assert.equal(R.hasValidSkipJudgment(sid, "detail"), false);
});
test("detail, neither outline.md nor intent.md: invalid", () => {
  const { sid } = judged("detail");
  assert.equal(R.hasValidSkipJudgment(sid, "detail"), false);
});
test("detail, intent.md fallback fresh but a condition is false: invalid", () => {
  const { sid, at } = judged("detail", { sd_single_approach: true, sd_no_open_decision: false });
  artifact(sid, "intent", at - MIN);
  assert.equal(R.hasValidSkipJudgment(sid, "detail"), false);
});
caseEnd();

caseBegin("outline-resolves-intent-only", "hooks/workflow-state/skip-signal-resolver.js");
test("outline, intent.md older than the judgment: valid", () => {
  const { sid, at } = judged("outline");
  artifact(sid, "intent", at - MIN);
  assert.equal(R.hasValidSkipJudgment(sid, "outline"), true);
});
test("outline, intent.md newer than the judgment: invalid", () => {
  const { sid, at } = judged("outline");
  artifact(sid, "intent", at + MIN);
  assert.equal(R.hasValidSkipJudgment(sid, "outline"), false);
});
test("outline, no intent.md but an older outline.md: invalid (no fallback to outline.md)", () => {
  const { sid, at } = judged("outline");
  artifact(sid, "outline", at - MIN);
  assert.equal(R.hasValidSkipJudgment(sid, "outline"), false);
});
caseEnd();

caseBegin("invalid-session-id", "hooks/workflow-state/skip-signal-resolver.js");
for (const sid of ["", null, undefined, "../escape", "a/b", "has space"]) {
  test(`session id ${JSON.stringify(sid)}: invalid, never throws`, () => {
    assert.equal(R.hasValidSkipJudgment(sid, "detail"), false);
  });
}
test("a valid session id with no recorded judgment: invalid", () => {
  const sid = `f3077-ssr-none-${++seq}`;
  artifact(sid, "intent", Date.now() - MIN);
  assert.equal(R.hasValidSkipJudgment(sid, "detail"), false);
});
caseEnd();
