#!/usr/bin/env node
// tests/hooks/feature-2935-standalone-echo.js
// Tests: hooks/confirm-checkpoint.js, hooks/confirm-checkpoint/standalone-echo.js, hooks/confirm-checkpoint/dialog-gate.js, hooks/lib/confirm-sentinel.js
// Tags: TL2, hooks, confirm-checkpoint, confirm-plan, standalone-echo, not-standalone, security, scope:issue-specific
// TL3 gap: the real Bash tool and permission dialog are not driven; confirm-checkpoint runs as a child
// on a PreToolUse stdin payload. Not covered: how Claude Code itself splits a compound command before
// the PreToolUse hook sees it.
// #2935: only a Bash command that is exactly the standalone CONFIRM echo moves the presentation state to
// the dialog. A chained, piped, substituted or newline-joined command carrying the sentinel is denied
// (not-standalone) with the state unchanged; the echo alone, even padded with whitespace, reaches the
// dialog. The USER_VERIFIED route is covered in feature-2935-user-verified.js.
"use strict";
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after: afterAll, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const restore = isolate();
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f2935se-"));
const NO_TX = path.join(SCRATCH, "no-transcripts");
fs.mkdirSync(NO_TX);
afterAll(() => {
  restore();
  try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const CE = require("../lib/confirm-env-fixture");
const SEED = require("../lib/presentation-state-seed");
const ROOT = path.resolve(__dirname, "..", "..");
const PST = require(path.join(ROOT, "hooks/lib/presentation-state"));
const CFG = CE.confirmEnvRoot(SCRATCH, { CONFIRM_OUTLINE: "on", PLAN_SYNC_REMOTE_URL: "" });
const show = (x) => { try { return JSON.stringify(x); } catch (_) { return String(x); } };

let seq = 0;
// asked() -> the id of a session whose Stop hook asked for the outline sentinel on the present plan.
function asked() {
  const sid = `2935cccc-${String(++seq).padStart(4, "0")}-4aaa-8bbb-${String(process.pid % 1e12).padStart(12, "0")}`;
  fs.writeFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-outline.md`), "# outline\n\nSynthetic plan body.\n");
  const p = CE.withConfirmEnv(CFG, () => SEED.seedAsked(sid, "outline"), { PLAN_SYNC_REMOTE_URL: "" });
  assert.ok(p, "fixture: the state was seeded");
  return sid;
}
// confirm(sid, toolName, toolInput, preload) -> {denied, dialog, reason, json}: confirm-checkpoint on a tool payload.
function confirm(sid, toolName, toolInput, preload) {
  const input = { session_id: sid, hook_event_name: "PreToolUse", tool_name: toolName, tool_input: toolInput };
  const env = Object.assign(CE.childEnvWith(CFG), { PLAN_SYNC_REMOTE_URL: "", CLAUDE_TRANSCRIPT_BASE_DIR: NO_TX, CONV_LANG: "english" });
  delete env.CLAUDE_CODE_SESSION_ID;
  const argv = [...(preload ? ["-r", preload] : []), path.join(ROOT, "hooks/confirm-checkpoint.js")];
  const r = spawnSync(process.execPath, argv, { input: JSON.stringify(input), env, encoding: "utf8", timeout: 60000, cwd: SCRATCH });
  let json = {};
  try { json = r.stdout ? JSON.parse(r.stdout) : {}; } catch (_) { json = { unparsed: r.stdout }; }
  const hso = json.hookSpecificOutput || {};
  const msg = typeof json.systemMessage === "string" ? json.systemMessage : "";
  const denied = hso.permissionDecision === "deny";
  return { json, denied, dialog: r.status === 0 && msg !== "" && !denied, reason: String(hso.permissionDecisionReason || "") };
}
const bash = (sid, command, preload) => confirm(sid, "Bash", { command }, preload);
// refusedUntouched(sid, member, name, c, before): not-standalone, no dialog, the state as it was.
function refusedUntouched(sid, member, name, c, before) {
  assert.ok(c.denied && !c.dialog, show(c.json));
  assert.ok(c.reason.includes(`${name} denied (not-standalone)`), c.reason);
  assert.ok(before !== null, "fixture: a state existed before the echo");
  assert.equal(SEED.stateBytes(sid, member), before, "the presentation state changed");
}

const ECHO = 'echo "<<WORKFLOW_CONFIRM_OUTLINE: approve the outline>>"';
const COMPOUND = [
  ["chained with &&", `${ECHO} && git push`],
  ["chained with ;", `${ECHO}; rm -rf build`],
  ["piped", `${ECHO} | tee approval.txt`],
  ["$(...) inside the reason", 'echo "<<WORKFLOW_CONFIRM_OUTLINE: approve $(id)>>"'],
  ["backtick inside the reason", 'echo "<<WORKFLOW_CONFIRM_OUTLINE: approve `id`>>"'],
  ["newline-joined", `${ECHO}\ngit push`],
];

caseBegin("compound-confirm-echo-is-denied-state-kept", "hooks/confirm-checkpoint/standalone-echo.js");
for (const [name, command] of COMPOUND) {
  test(`CONFIRM_OUTLINE ${name}: denied (not-standalone), the state is kept byte-for-byte`, () => {
    const sid = asked();
    const before = SEED.stateBytes(sid, "outline");
    refusedUntouched(sid, "outline", "CONFIRM_OUTLINE", bash(sid, command), before);
  });
}
caseEnd();

caseBegin("standalone-confirm-echo-reaches-the-dialog", "hooks/confirm-checkpoint.js");
test("the echo alone padded with whitespace reaches the dialog, also after a compound deny", () => {
  const sid = asked();
  const first = bash(sid, `${ECHO} && git push`);
  assert.ok(first.denied, `fixture: the compound form is denied first: ${show(first.json)}`);
  const c = bash(sid, `  ${ECHO}  \n`);
  assert.ok(c.dialog && !c.denied, `the padded standalone echo: ${show(c.json)}`);
  assert.equal(SEED.stageOf(sid, "outline"), PST.STAGES.DIALOG_REACHED);
});
caseEnd();

// Only the Bash tool reaches the permissions.ask dialog row, so the same standalone echo issued through
// runInTerminal or a one-item runCommands list is denied (not-standalone) with the state kept, on both routes.
const UV_ECHO = 'echo "<<WORKFLOW_USER_VERIFIED: the user verified the release>>"';
const NON_BASH = [
  ["runInTerminal", (e) => ({ command: e })],
  ["runCommands", (e) => ({ commands: [e] })],
];
caseBegin("non-bash-tool-confirm-echo-denied-state-kept", "hooks/confirm-checkpoint.js");
for (const [tool, mk] of NON_BASH) {
  test(`CONFIRM_OUTLINE standalone echo via ${tool}: denied (not-standalone), the state is kept`, () => {
    const sid = asked();
    const before = SEED.stateBytes(sid, "outline");
    refusedUntouched(sid, "outline", "CONFIRM_OUTLINE", confirm(sid, tool, mk(ECHO)), before);
  });
}
caseEnd();

caseBegin("non-bash-tool-user-verified-echo-denied-state-kept", "hooks/confirm-checkpoint/user-verified.js");
for (const [tool, mk] of NON_BASH) {
  test(`USER_VERIFIED standalone echo via ${tool}: denied (not-standalone), the state is kept`, () => {
    const sid = asked();
    const moved = PST.advance(sid, "user_verification", { version: "a".repeat(40), turnId: "t-uv", stage: PST.STAGES.SENTINEL_ASKED });
    assert.equal(moved, "advanced", "fixture: the PR state was seeded");
    const before = SEED.stateBytes(sid, "user_verification");
    refusedUntouched(sid, "user_verification", "USER_VERIFIED", confirm(sid, tool, mk(UV_ECHO)), before);
  });
}
caseEnd();

caseBegin("bash-standalone-echo-still-passes", "hooks/confirm-checkpoint/standalone-echo.js");
test("Bash standalone USER_VERIFIED echo passes the shape gate (any deny is not not-standalone)", () => {
  const c = bash(asked(), UV_ECHO);
  assert.doesNotMatch(c.reason, /not-standalone/, show(c.json));
});
caseEnd();

// The dialog opens only when the state that limits it to one opening could be written.
const FAULT = path.join(SCRATCH, "state-write-fault-preload.js");
fs.writeFileSync(FAULT, [
  "\"use strict\";",
  "const fs = require(\"fs\");",
  "const orig = fs.renameSync;",
  "fs.renameSync = function (from, to) {",
  "  if (String(to).includes(\".presentation-state-\")) throw Object.assign(new Error(\"injected\"), { code: \"EIO\" });",
  "  return orig.apply(this, arguments);",
  "};",
  "",
].join("\n"));
caseBegin("state-that-cannot-be-written-opens-no-dialog", "hooks/confirm-checkpoint/dialog-gate.js");
test("the state cannot be written: denied (unwritable-state), the state stays; once it can be, the echo passes", () => {
  const sid = asked();
  const before = SEED.stateBytes(sid, "outline");
  const c = bash(sid, ECHO, FAULT);
  assert.ok(c.denied && !c.dialog, show(c.json));
  assert.match(c.reason, /denied \(unwritable-state\)/, c.reason);
  assert.equal(SEED.stateBytes(sid, "outline"), before, "the state is the one asked for");
  const ok = bash(sid, ECHO);
  assert.ok(ok.dialog && !ok.denied, `the state can be written again: ${show(ok.json)}`);
});
caseEnd();

// denyUnlessStandalone(command, name, sid, toolName) called directly: a missing toolName is not Bash.
const { denyUnlessStandalone } = require(path.join(ROOT, "hooks/confirm-checkpoint/standalone-echo.js"));
function callGate(args) {
  const exit = process.exit;
  const write = process.stdout.write;
  let out = "";
  let exited = null;
  process.exit = (c) => { exited = c === undefined ? 0 : c; throw Object.assign(new Error("exit"), { gateExit: true }); };
  process.stdout.write = (chunk) => { out += String(chunk); return true; };
  try {
    denyUnlessStandalone(...args);
  } catch (e) {
    if (!e || !e.gateExit) throw e;
  } finally {
    process.exit = exit;
    process.stdout.write = write;
  }
  let json = {};
  try { json = out ? JSON.parse(out) : {}; } catch (_) { json = { unparsed: out }; }
  return { exited, denied: (json.hookSpecificOutput || {}).permissionDecision === "deny", reason: String(json.reason || "") };
}
caseBegin("deny-unless-standalone-requires-bash-tool-name", "hooks/confirm-checkpoint/standalone-echo.js");
test("no toolName: the standalone echo is denied and the process exits", () => {
  const g = callGate([ECHO, "CONFIRM_OUTLINE", null]);
  assert.ok(g.denied && g.exited === 0, show(g));
  assert.match(g.reason, /CONFIRM_OUTLINE denied \(not-standalone\)/, g.reason);
});
test("toolName undefined or runInTerminal: denied; toolName Bash: returns without output or exit", () => {
  assert.ok(callGate([ECHO, "CONFIRM_OUTLINE", null, undefined]).denied, "undefined toolName");
  assert.ok(callGate([ECHO, "CONFIRM_OUTLINE", null, "runInTerminal"]).denied, "runInTerminal");
  const ok = callGate([ECHO, "CONFIRM_OUTLINE", null, "Bash"]);
  assert.ok(!ok.denied && ok.exited === null, show(ok));
});
caseEnd();
