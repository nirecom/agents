#!/usr/bin/env node
// tests/hooks/feature-2935-standalone-echo.js
// Tests: hooks/confirm-checkpoint.js, hooks/confirm-checkpoint/standalone-echo.js, hooks/lib/confirm-sentinel.js
// Tags: TL2, hooks, confirm-checkpoint, confirm-plan, presentation-receipt, standalone-echo, not-standalone, security, spend-before-consume, scope:issue-specific
// TL3 gap: the real Bash tool and permission dialog are not driven; confirm-checkpoint runs as a child
// on a PreToolUse stdin payload after a real Stop wrote the receipt. Not covered: how Claude Code
// itself splits a compound command before the PreToolUse hook sees it.
// #2935 C5: only a Bash command that is exactly the standalone CONFIRM echo consumes the presentation
// receipt. A chained, piped, substituted or newline-joined command carrying the sentinel is denied
// (not-standalone) and the receipt is kept; the echo alone, even padded with whitespace, reaches the
// dialog and consumes it. The USER_VERIFIED route is covered in feature-2935-user-verified.js.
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
fs.mkdirSync(path.join(SCRATCH, "no-transcripts"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(SCRATCH, "no-transcripts");
process.env.PLAN_SYNC_REMOTE_URL = "";
for (const k of ["CLAUDE_CODE_SESSION_ID", "PLAN_LANG", "CONV_LANG"]) delete process.env[k];
process.chdir(SCRATCH);
afterAll(() => {
  process.chdir(os.tmpdir());
  restore();
  try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const R = require("./feature-2729-presentation-receipt/fixture");
const PCAS = require("../lib/pre-confirm-audit-settle");
const show = (x) => { try { return JSON.stringify(x); } catch (_) { return String(x); } };

let tag = 9800;
// presented() -> an outline session whose real Stop wrote the receipt from a recorded presentation.
function presented() {
  const s = R.sessionAt("outline", { tag: ++tag });
  const st = R.stop(s.sid, R.presentTurn(s, ["outline"], "Here is the plan.\n\n" + R.linesFor(s.sid, "outline").urlLine, { record: true }));
  assert.ok(R.receiptExists(s.sid, "outline"), `fixture: the Stop wrote the outline receipt: ${st.out}`);
  return s;
}
// confirm(s, command, preload) -> {denied, dialog, reason, json}: confirm-checkpoint on a Bash command;
// preload adds one more --require to the fixture's NODE_OPTIONS.
function confirm(s, command, preload) {
  return confirmTool(s, "Bash", { command }, preload);
}
// confirmTool(s, toolName, toolInput, preload): the same child run for any command tool's payload.
function confirmTool(s, toolName, toolInput, preload) {
  PCAS.trySettle(s.sid, "outline", "CONTINUE");
  const input = { session_id: s.sid, hook_event_name: "PreToolUse", tool_name: toolName, tool_input: toolInput };
  const env = R.envFor({});
  if (preload) env.NODE_OPTIONS = `${env.NODE_OPTIONS || ""} --require "${preload.replace(/\\/g, "/")}"`;
  const r = spawnSync(process.execPath, [path.join(R.ROOT, "hooks/confirm-checkpoint.js")], {
    input: JSON.stringify(input), env, encoding: "utf8", timeout: 60000, cwd: R.TDIR,
  });
  let json = {};
  try { json = r.stdout ? JSON.parse(r.stdout) : {}; } catch (_) { json = { unparsed: r.stdout }; }
  const hso = json.hookSpecificOutput || {};
  const msg = typeof json.systemMessage === "string" ? json.systemMessage : "";
  const denied = hso.permissionDecision === "deny";
  return { rc: r.status, json, denied, dialog: r.status === 0 && msg !== "" && !denied, reason: String(hso.permissionDecisionReason || "") };
}

const ECHO = R.echoOf("outline");
const COMPOUND = [
  ["chained with &&", `${ECHO} && git push`],
  ["chained with ;", `${ECHO}; rm -rf build`],
  ["piped", `${ECHO} | tee approval.txt`],
  ["$(...) inside the reason", 'echo "<<WORKFLOW_CONFIRM_OUTLINE: approve $(id)>>"'],
  ["backtick inside the reason", 'echo "<<WORKFLOW_CONFIRM_OUTLINE: approve `id`>>"'],
  ["newline-joined", `${ECHO}\ngit push`],
];

caseBegin("compound-confirm-echo-is-denied-receipt-kept", "hooks/confirm-checkpoint/standalone-echo.js");
for (const [name, command] of COMPOUND) {
  test(`CONFIRM_OUTLINE ${name}: denied (not-standalone), the receipt is kept byte-for-byte`, () => {
    const s = presented();
    const before = fs.readFileSync(R.receiptPath(s.sid, "outline"), "utf8");
    const c = confirm(s, command);
    assert.ok(c.denied && !c.dialog, `${name}: ${show(c.json)}`);
    assert.match(c.reason, /CONFIRM_OUTLINE denied \(not-standalone\)/, c.reason);
    assert.equal(fs.readFileSync(R.receiptPath(s.sid, "outline"), "utf8"), before, `${name}: the receipt changed or was consumed`);
  });
}
caseEnd();

caseBegin("standalone-confirm-echo-consumes", "hooks/confirm-checkpoint.js");
test("the echo alone padded with whitespace reaches the dialog and consumes the receipt, also after a compound deny", () => {
  const s = presented();
  const first = confirm(s, `${ECHO} && git push`);
  assert.ok(first.denied, `fixture: the compound form is denied first: ${show(first.json)}`);
  const c = confirm(s, `  ${ECHO}  \n`);
  assert.ok(c.dialog && !c.denied, `the padded standalone echo: ${show(c.json)}`);
  assert.ok(!R.receiptExists(s.sid, "outline"), "the dialog consumed the receipt");
});
caseEnd();

// #2935 C5: only the Bash tool reaches the permissions.ask dialog row, so the same standalone echo issued
// through runInTerminal or a one-item runCommands list is denied (not-standalone) with the receipt kept,
// on both the CONFIRM_* and the USER_VERIFIED routes; Bash alone passes.
const UV_ECHO = 'echo "<<WORKFLOW_USER_VERIFIED: the user verified the release>>"';
const NON_BASH = [
  ["runInTerminal", (e) => ({ command: e })],
  ["runCommands (one item)", (e) => ({ commands: [e] })],
];
const toolNameOf = (label) => label.split(" ")[0];
caseBegin("non-bash-tool-confirm-echo-denied-receipt-kept", "hooks/confirm-checkpoint.js");
for (const [label, mk] of NON_BASH) {
  test(`CONFIRM_OUTLINE standalone echo via ${label}: denied (not-standalone), the receipt is kept byte-for-byte`, () => {
    const s = presented();
    const before = fs.readFileSync(R.receiptPath(s.sid, "outline"), "utf8");
    const c = confirmTool(s, toolNameOf(label), mk(ECHO));
    assert.ok(c.denied && !c.dialog, `${label}: ${show(c.json)}`);
    assert.match(c.reason, /CONFIRM_OUTLINE denied \(not-standalone\)/, c.reason);
    assert.equal(fs.readFileSync(R.receiptPath(s.sid, "outline"), "utf8"), before, `${label}: the receipt changed or was consumed`);
  });
}
caseEnd();

caseBegin("non-bash-tool-user-verified-echo-denied-receipt-kept", "hooks/confirm-checkpoint/user-verified.js");
for (const [label, mk] of NON_BASH) {
  test(`USER_VERIFIED standalone echo via ${label}: denied (not-standalone), the receipt is kept byte-for-byte`, () => {
    const s = presented();
    const body = JSON.stringify({ marker: "uv-receipt-fixture" });
    R.writeReceiptRaw(s.sid, "user_verification", body);
    const c = confirmTool(s, toolNameOf(label), mk(UV_ECHO));
    assert.ok(c.denied && !c.dialog, `${label}: ${show(c.json)}`);
    assert.match(c.reason, /USER_VERIFIED denied \(not-standalone\)/, c.reason);
    assert.equal(fs.readFileSync(R.receiptPath(s.sid, "user_verification"), "utf8"), body, `${label}: the receipt changed or was consumed`);
  });
}
caseEnd();

caseBegin("bash-standalone-echo-still-passes", "hooks/confirm-checkpoint/standalone-echo.js");
test("regression: Bash standalone CONFIRM_OUTLINE echo reaches the dialog and consumes the receipt", () => {
  const s = presented();
  const c = confirmTool(s, "Bash", { command: ECHO });
  assert.ok(c.dialog && !c.denied, show(c.json));
  assert.ok(!R.receiptExists(s.sid, "outline"), "the dialog consumed the receipt");
});
test("regression: Bash standalone USER_VERIFIED echo passes the shape gate (any deny is not not-standalone)", () => {
  const s = presented();
  const c = confirmTool(s, "Bash", { command: UV_ECHO });
  assert.doesNotMatch(c.reason, /not-standalone/, show(c.json));
});
caseEnd();

// denyUnlessStandalone(command, name, sid, toolName) called directly: a missing toolName is not Bash.
const { denyUnlessStandalone } = require(path.join(R.ROOT, "hooks/confirm-checkpoint/standalone-echo.js"));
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

// #2935 C9: CONFIRM spends the presentation record before it consumes the receipt. When the spend
// fails the echo is denied (spend-failed) and the receipt stays, so a consumed receipt never sits
// beside an unspent record a later recovery could form it again from.
const PREC = require(path.join(R.ROOT, "hooks/lib/presentation-record"));
const SPEND_FAULT = path.join(__dirname, "feature-2935-standalone-echo", "spend-fault-preload.js");
caseBegin("confirm-spend-before-consume", "hooks/confirm-checkpoint.js");
test("the record cannot be spent: CONFIRM_OUTLINE denied (spend-failed), receipt kept, record unspent", () => {
  const s = presented();
  const before = fs.readFileSync(R.receiptPath(s.sid, "outline"), "utf8");
  const c = confirm(s, ECHO, SPEND_FAULT);
  assert.ok(c.denied && !c.dialog, `the spend fault denies: ${show(c.json)}`);
  assert.match(c.reason, /spend-failed|could not be marked spent/, c.reason);
  assert.equal(fs.readFileSync(R.receiptPath(s.sid, "outline"), "utf8"), before, "the receipt changed or was consumed");
  const rec = PREC.readRecord(s.sid, "outline");
  assert.ok(rec && !rec.spentAt, `the record stays unspent: ${show(rec)}`);
  const ok = confirm(s, ECHO);
  assert.ok(ok.dialog && !ok.denied, `once the spend works the echo reaches the dialog: ${show(ok.json)}`);
  assert.ok(!R.receiptExists(s.sid, "outline"), "the dialog consumed the receipt");
  assert.ok(PREC.readRecord(s.sid, "outline").spentAt, "the record is spent with the consume");
});
caseEnd();
