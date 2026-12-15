#!/usr/bin/env node
"use strict";
// Tests: hooks/lib/conv-lang-tool-call.js, hooks/lib/conv-lang.js, hooks/progress-nudge.js, hooks/workflow-mark/emit.js, hooks/workflow-run-tests.js, hooks/show-plan-link.js, hooks/stop-final-report-guard.js
// Tags: TL1, TL2, hooks, conv-lang, directive-ledger, additional-context, issue-3280, scope:issue-specific
// #3280 change 3: withConvLangForToolCall prefixes the CONV_LANG directive at most once per tool call
// (due calls are left to the periodic reinject); every case the ledger cannot judge keeps the prefix.
// Block reasons keep withConvLang, which always prefixes. Design: the #3280 detail plan, change 3.
// TL3 gap (what this test does NOT catch):
// - several real hooks of one Claude Code tool call racing on the ledger; the hooks here run one at a time
// Closest-to-action mitigation: plan step 11 counts directive records in one real autonomous session.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");
const F = require("./feature-3280-directive-ledger/fixture");
const K = require("./feature-3280-conv-lang-tool-call/callers");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3280-tc-"));
const BASE = path.join(TMP, "transcript-base");
fs.mkdirSync(BASE);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = BASE;
process.env.CONV_LANG = "japanese";
const TX = path.join(TMP, "empty.jsonl");
fs.writeFileSync(TX, "");
const HOME_CWD = process.cwd();
process.chdir(TMP);
after(() => { process.chdir(HOME_CWD); restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const W = () => F.lib("conv-lang-tool-call.js");
const directive = () => require(F.libPath("conv-lang.js")).getConvLangInjection();
const TEXT = "HOOK-TEXT";
const prefixed = () => `${directive()}\n${TEXT}`;
const at = (sid, id, extra) => F.input(sid, id, TX, extra);
const ctx = { F, TMP, TX, TEXT, prefixed, directive };

caseBegin("wrapper-exports-and-no-directive", "hooks/lib/conv-lang-tool-call.js");
test("wrapper-exports-and-no-directive", () => {
  assert.strictEqual(typeof W().withConvLangForToolCall, "function", "withConvLangForToolCall is exported");
  const sid = F.newSid("nodir");
  process.env.CONV_LANG = "english";
  try {
    assert.strictEqual(W().withConvLangForToolCall(TEXT, at(sid, "a1")), TEXT, "english: the text comes back unchanged");
    process.env.CONV_LANG = "any";
    assert.strictEqual(W().withConvLangForToolCall(TEXT, at(sid, "a2")), TEXT, "any: unchanged");
  } finally { process.env.CONV_LANG = "japanese"; }
  assert.strictEqual(F.readCar(sid), null, "no directive -> the ledger is never touched");
});
caseEnd();

caseBegin("wrapper-non-posttooluse-keeps-prefix", "hooks/lib/conv-lang-tool-call.js");
test("wrapper-non-posttooluse-keeps-prefix", () => {
  const sid = F.newSid("event");
  for (const ev of ["UserPromptSubmit", "Stop", "SessionStart"]) {
    for (const n of [1, 2]) {
      const got = W().withConvLangForToolCall(TEXT, at(sid, "e1", { hook_event_name: ev }));
      assert.strictEqual(got, prefixed(), `${ev} call ${n}: prefixed every time`);
    }
  }
  const noEvent = at(sid, "e2");
  delete noEvent.hook_event_name;
  assert.strictEqual(W().withConvLangForToolCall(TEXT, noEvent), prefixed(), "no hook_event_name: prefixed");
  assert.strictEqual(F.readCar(sid), null, "a non-PostToolUse call records nothing");
});
caseEnd();

caseBegin("wrapper-missing-fields-fail-open", "hooks/lib/conv-lang-tool-call.js");
test("wrapper-missing-fields-fail-open", () => {
  const sid = F.newSid("miss");
  const noId = at(sid, "x");
  delete noId.tool_use_id;
  const rows = [["null input", null], ["undefined input", undefined], ["string input", "x"],
    ["no session_id", at(undefined, "m1")], ["empty session_id", at("", "m2")], ["no tool_use_id", noId],
    ["empty tool_use_id", at(sid, "")], ["subagent", at(sid, "m3", { agent_id: "agent-1" })],
    ["traversal session_id", at("../evil", "m4")]];
  for (const [label, inp] of rows) {
    for (const n of [1, 2]) assert.strictEqual(W().withConvLangForToolCall(TEXT, inp), prefixed(), `${label} call ${n}: prefixed`);
  }
  assert.strictEqual(F.readCar(sid), null, "the skipped calls record nothing for the session");
  assert.ok(!fs.existsSync(path.join(process.env.WORKFLOW_STATE_DIR, "..", "evil.control")), "no traversal write");
});
caseEnd();

caseBegin("wrapper-prefixes-once-per-call", "hooks/lib/conv-lang-tool-call.js");
test("wrapper-prefixes-once-per-call", () => {
  const sid = F.newSid("once");
  assert.strictEqual(W().withConvLangForToolCall(TEXT, at(sid, "p1")), prefixed(), "first hook of call p1: prefixed");
  assert.strictEqual(W().withConvLangForToolCall(TEXT, at(sid, "p1")), TEXT, "second hook of call p1: not prefixed again");
  assert.strictEqual(W().withConvLangForToolCall("OTHER", at(sid, "p1")), "OTHER", "third hook of call p1: not prefixed");
  assert.strictEqual(W().withConvLangForToolCall(TEXT, at(sid, "p2")), prefixed(), "the next call p2: prefixed again");
  const car = F.readCar(sid) || {};
  assert.strictEqual(car.count, 2, `two tool calls counted: ${JSON.stringify(car)}`);
  const p1 = (car.calls || []).find((c) => c.id === "p1") || {};
  assert.strictEqual(p1.prefixed, true, "call p1 recorded as prefixed");
});
caseEnd();

caseBegin("wrapper-due-call-left-to-reinject", "hooks/lib/conv-lang-tool-call.js");
test("wrapper-due-call-left-to-reinject", () => {
  const sid = F.newSid("due");
  F.seedCar(sid, { count: 9, epoch: 0, calls: [] });
  assert.strictEqual(W().withConvLangForToolCall(TEXT, at(sid, "d1")), TEXT, "the 10th call is due: no prefix");
  assert.strictEqual(W().withConvLangForToolCall(TEXT, at(sid, "d1")), TEXT, "a second hook of the due call: no prefix");
  const car = F.readCar(sid) || {};
  assert.strictEqual(car.count, 10, "the wrapper counts the call but leaves the reset to the reinject");
  const d1 = (car.calls || []).find((c) => c.id === "d1") || {};
  assert.strictEqual(d1.due, true, "call d1 recorded as due");
  assert.notStrictEqual(d1.prefixed, true, "a due call is never marked prefixed");
});
caseEnd();

caseBegin("wrapper-ledger-failure-keeps-prefix", "hooks/lib/conv-lang-tool-call.js");
test("wrapper-ledger-failure-keeps-prefix", () => {
  const sid = F.newSid("lock");
  F.seedCar(sid, { count: 9, epoch: 0, calls: [] });
  const before = fs.readFileSync(F.carPath(sid), "utf8");
  const release = F.holdLock(sid);
  let got;
  let ms;
  try {
    const t0 = Date.now();
    got = W().withConvLangForToolCall(TEXT, at(sid, "l1"));
    ms = Date.now() - t0;
  } finally { release(); }
  assert.strictEqual(got, prefixed(), "a held lock -> prefixed (fail-open), even on a due count");
  assert.ok(ms >= 300 && ms < 1900, `the wrapper waits about LOCK_WAIT_MS 500, not the reinject's 1000: ${ms} ms`);
  assert.strictEqual(fs.readFileSync(F.carPath(sid), "utf8"), before, "the sidecar is untouched");
  const bad = F.newSid("corrupt");
  F.seedCar(bad, "{not json");
  assert.strictEqual(W().withConvLangForToolCall(TEXT, at(bad, "c1")), prefixed(), "a corrupt sidecar reads as empty: prefixed");
});
caseEnd();

caseBegin("block-reason-wrapper-always-prefixes", "hooks/lib/conv-lang.js");
test("block-reason-wrapper-always-prefixes", () => {
  const { withConvLang } = require(F.libPath("conv-lang.js"));
  const sid = F.newSid("block");
  F.seedCar(sid, { count: 9, epoch: 0, calls: [] });
  assert.strictEqual(withConvLang(TEXT), prefixed(), "withConvLang ignores the ledger");
  assert.strictEqual(withConvLang(TEXT), prefixed(), "and prefixes every time");
  assert.deepStrictEqual(F.readCar(sid), { count: 9, epoch: 0, calls: [] }, "withConvLang never writes the ledger");
});
caseEnd();

caseBegin("progress-nudge-one-directive-per-call", "hooks/progress-nudge.js");
test("progress-nudge-one-directive-per-call", () => K.progressNudge(ctx));
caseEnd();

caseBegin("workflow-mark-emit-one-directive-per-call", "hooks/workflow-mark/emit.js");
test("workflow-mark-emit-one-directive-per-call", () => K.workflowMarkEmit(ctx));
caseEnd();

caseBegin("workflow-run-tests-one-directive-per-call", "hooks/workflow-run-tests.js");
test("workflow-run-tests-one-directive-per-call", () => K.workflowRunTests(ctx));
caseEnd();

caseBegin("show-plan-link-one-directive-per-call", "hooks/show-plan-link.js");
test("show-plan-link-one-directive-per-call", () => K.showPlanLink(ctx));
caseEnd();

caseBegin("stop-final-report-guard-prefixes-reason", "hooks/stop-final-report-guard.js");
test("stop-final-report-guard-prefixes-reason", () => K.finalReportGuard(ctx));
caseEnd();
