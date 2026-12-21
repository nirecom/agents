"use strict";
// Tests: hooks/stop-confirm-plan-guard.js
// Tags: TL2, hooks, stop-hook, confirm-plan, conv-lang, model-facing, scope:issue-specific
// #2731 R2: every block reason of the Stop hook starts with the CONV_LANG injection exactly once,
// whichever check wrote it, and is the bare text when the language needs no injection.
// TL3 gap (what this test does NOT catch):
// - how the real Claude Code host feeds the Stop block reason back to the model
// Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED
// preflight via bin/check-verification-gate.sh category: hook-registration.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const C = require("../lib/system-message-contract");
after(() => { X.finish(); restore(); });

const HOOK = "hooks/stop-confirm-plan-guard.js";
// Japanese prose built from code points so the file stays ASCII-only.
const JA_TEXT = String.fromCharCode(0x3053, 0x306e, 0x8a08, 0x753b, 0x306f, 0x65e5, 0x672c, 0x8a9e, 0x3067, 0x66f8, 0x304b, 0x308c, 0x305f, 0x672c, 0x6587, 0x3067, 0x3059, 0x3002);
const JA = { body: `${X.body("outline", "fixture", "v1")}\n${JA_TEXT}\n` };

function injection(lang) {
  const saved = process.env.CONV_LANG;
  process.env.CONV_LANG = lang;
  try { return require(path.join(X.ROOT, "hooks/lib/conv-lang.js")).getConvLangInjection(); } finally {
    if (saved === undefined) delete process.env.CONV_LANG; else process.env.CONV_LANG = saved;
  }
}

const scene = (lang, o) => X.planScene("outline", Object.assign({ conf: { CONV_LANG: lang } }, o));
// afterEcho(s): the turn's last entry is an approval echo that ran, with nothing after it.
function afterEcho(s) {
  const add = (type, content) => fs.appendFileSync(s.transcript, JSON.stringify({ type, message: { role: type, content } }) + "\n");
  add("assistant", [{ type: "tool_use", id: "e1", name: "Bash", input: { command: X.command(s) } }]);
  add("user", [{ type: "tool_result", tool_use_id: "e1", content: "ok" }]);
  return X.spawnHook(HOOK, X.stopInput(s, ""), X.envOf(s), s.cwd);
}
const presented = (s) => X.stop(s, X.line(s));

// Each scenario -> [the Stop result, a pattern of the block it must reach].
const SCENARIOS = {
  "layer 2 follow-up": async (lang) => [await afterEcho(scene(lang)), /\[confirm-plan\] Layer 2\/follow-up/],
  "layer 2 plan-lang": async (lang) => [await afterEcho(scene(lang, JA)), /\[confirm-plan\] Layer 2\/plan-lang/],
  "presented plan-lang": async (lang) => [await presented(scene(lang, JA)), /\[confirm-plan\] Layer 2\/plan-lang/],
  "line not shown": async (lang) => [await X.stop(scene(lang), "I rewrote the outline; more to come."), /\[confirm-plan\][^]*outline: https:/],
  "sentinel request": async (lang) => [await presented(scene(lang)), /\[confirm-plan\][^]*WORKFLOW_CONFIRM_OUTLINE/],
};

caseBegin("every-block-reason-carries-the-conv-lang-injection-once", HOOK);
for (const [name, run] of Object.entries(SCENARIOS)) {
  test(`japanese: ${name} -> the injection once, then the reason`, async () => {
    const [r, kind] = await run("japanese");
    assert.ok(J.blocked(r), J.show(r));
    const reason = J.reasonOf(r);
    assert.match(reason, kind);
    const inj = injection("japanese");
    assert.ok(inj, "fixture: japanese resolves to an injection");
    assert.ok(reason.startsWith(`${inj}\n`), `starts with the injection:\n${reason}`);
    assert.ok(C.prefixedOnce(reason, "japanese"), `exactly once:\n${reason}`);
  });
  test(`english: ${name} -> the bare reason`, async () => {
    const [r, kind] = await run("english");
    assert.ok(J.blocked(r), J.show(r));
    const reason = J.reasonOf(r);
    assert.match(reason, kind);
    assert.strictEqual(injection("english"), null, "fixture: english resolves to no injection");
    assert.strictEqual(C.countDirective(reason), 0, reason);
    assert.ok(reason.startsWith("[confirm-plan]"), reason);
  });
}
caseEnd();
