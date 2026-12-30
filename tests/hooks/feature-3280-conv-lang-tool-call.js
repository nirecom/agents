#!/usr/bin/env node
"use strict";
// Tests: hooks/lib/conv-lang-tool-call.js, hooks/lib/conv-lang.js, hooks/progress-nudge.js, hooks/workflow-mark/emit.js, hooks/workflow-run-tests.js, hooks/show-plan-link.js, hooks/stop-verbatim-display-guard.js
// Tags: TL1, TL2, hooks, conv-lang, directive-ledger, additional-context, issue-3280, scope:issue-specific
// #3280 reopen: withConvLangForToolCall adds no directive to a main-session PostToolUse call (tool_use_id and a
// valid session_id; the periodic reinject, UserPromptSubmit and the correction carry it) and never touches the
// ledger. Subagent, no tool_use_id, malformed session_id and non-PostToolUse inputs are prefixed every time.
// Block reasons keep withConvLang, which always prefixes. Design: the #3280 reopen detail plan, decisions 1-2.
// TL3 gap (what this test does NOT catch):
// - several real hooks of one Claude Code tool call; the hooks here run one at a time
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
    ["traversal session_id", at("../evil", "m4")], ["malformed session_id without a separator", at("a b", "m5")]];
  for (const [label, inp] of rows) {
    for (const n of [1, 2]) assert.strictEqual(W().withConvLangForToolCall(TEXT, inp), prefixed(), `${label} call ${n}: prefixed`);
  }
  assert.strictEqual(F.readCar(sid), null, "the skipped calls record nothing for the session");
  assert.ok(!fs.existsSync(path.join(process.env.WORKFLOW_STATE_DIR, "..", "evil.control")), "no traversal write");
});
caseEnd();

caseBegin("wrapper-main-posttooluse-no-prefix", "hooks/lib/conv-lang-tool-call.js");
test("wrapper-main-posttooluse-no-prefix", () => {
  const sid = F.newSid("main");
  assert.strictEqual(W().withConvLangForToolCall(TEXT, at(sid, "p1")), TEXT, "first hook of call p1: unchanged");
  assert.strictEqual(W().withConvLangForToolCall(TEXT, at(sid, "p1")), TEXT, "second hook of call p1: unchanged");
  assert.strictEqual(W().withConvLangForToolCall("OTHER", at(sid, "p1")), "OTHER", "third hook of call p1: unchanged");
  assert.strictEqual(W().withConvLangForToolCall(TEXT, at(sid, "p2")), TEXT, "the next call p2: unchanged");
  assert.strictEqual(fs.existsSync(F.carPath(sid)), false, "the wrapper creates no sidecar");
  const due = F.newSid("due");
  F.seedCar(due, { count: 9, epoch: 0, calls: [] });
  assert.strictEqual(W().withConvLangForToolCall(TEXT, at(due, "d1")), TEXT, "a due count: unchanged");
  assert.strictEqual(W().withConvLangForToolCall(TEXT, at(due, "d1")), TEXT, "a second hook of that call: unchanged");
  assert.deepStrictEqual(F.readCar(due), { count: 9, epoch: 0, calls: [] }, "the count stays 9 and no call is recorded");
});
caseEnd();

caseBegin("wrapper-ignores-ledger-lock", "hooks/lib/conv-lang-tool-call.js");
test("wrapper-ignores-ledger-lock", () => {
  W().withConvLangForToolCall(TEXT, at(F.newSid("warm"), "w0"));
  const sid = F.newSid("lock");
  F.seedCar(sid, { count: 3, epoch: 0, calls: [] });
  const before = fs.readFileSync(F.carPath(sid), "utf8");
  const release = F.holdLock(sid);
  let got;
  let ms;
  try {
    const t0 = Date.now();
    got = W().withConvLangForToolCall(TEXT, at(sid, "l1"));
    ms = Date.now() - t0;
  } finally { release(); }
  assert.strictEqual(got, TEXT, "a held lock: the text comes back unchanged");
  assert.ok(ms < 300, `the wrapper does not wait on the ledger lock: ${ms} ms`);
  assert.strictEqual(fs.readFileSync(F.carPath(sid), "utf8"), before, "the sidecar is untouched");
  const bad = F.newSid("corrupt");
  F.seedCar(bad, "{not json");
  assert.strictEqual(W().withConvLangForToolCall(TEXT, at(bad, "c1")), TEXT, "a corrupt sidecar: unchanged");
  assert.strictEqual(fs.readFileSync(F.carPath(bad), "utf8"), "{not json", "the corrupt sidecar is not rewritten");
});
caseEnd();

caseBegin("wrapper-ledger-load-failure", "hooks/lib/conv-lang-tool-call.js");
test("wrapper-ledger-load-failure", () => {
  const preload = path.join(TMP, "ledger-load-failure.js");
  fs.writeFileSync(preload, [
    "const M = require('module'); const load = M._load;",
    "M._load = function (req, ...rest) {",
    "  if (/directive-ledger(\\.js)?$/.test(req)) throw new Error('f3280 ledger load failure');",
    "  return load.call(this, req, ...rest);",
    "};",
  ].join("\n"));
  const driver = [
    "const [, , lib, ledger, text, inputs] = process.argv;",
    "let blocked = false; try { require(ledger); } catch (_e) { blocked = true; }",
    "const W = require(lib);",
    "process.stdout.write(JSON.stringify({ blocked, out: JSON.parse(inputs).map((i) => W.withConvLangForToolCall(text, i)) }));",
  ].join("\n");
  const sid = F.newSid("loadfail");
  const noId = at(sid, "x");
  delete noId.tool_use_id;
  const rows = [["main PostToolUse", at(sid, "f1"), TEXT], ["subagent", at(sid, "f2", { agent_id: "agent-1" }), prefixed()],
    ["UserPromptSubmit", at(sid, "f3", { hook_event_name: "UserPromptSubmit" }), prefixed()], ["no tool_use_id", noId, prefixed()],
    ["malformed session_id on a main PostToolUse", at("../evil", "f4"), TEXT]];
  const env = Object.assign({}, process.env, { CONV_LANG: "japanese", NODE_OPTIONS: `--require "${preload.replace(/\\/g, "/")}"` });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = require("node:child_process").spawnSync(process.execPath, ["-e", driver, "--", "eval",
    F.libPath("conv-lang-tool-call.js"), F.libPath("directive-ledger.js"), TEXT, JSON.stringify(rows.map((x) => x[1]))],
  { env, cwd: TMP, encoding: "utf8", timeout: 30000 });
  assert.strictEqual(r.status, 0, `driver exit ${r.status}: ${r.stderr}`);
  const res = JSON.parse(r.stdout);
  assert.strictEqual(res.blocked, true, "fixture: the preload makes directive-ledger.js fail to load");
  rows.forEach(([label, , want], i) => assert.strictEqual(res.out[i], want, `${label}: ${JSON.stringify(res.out[i])}`));
  assert.strictEqual(F.readCar(sid), null, "nothing is recorded");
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

caseBegin("stop-verbatim-display-guard-prefixes-reason", "hooks/stop-verbatim-display-guard.js");
test("stop-verbatim-display-guard-prefixes-reason", () => K.verbatimDisplayGuard(ctx));
caseEnd();
