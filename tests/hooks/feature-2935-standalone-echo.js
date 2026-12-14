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
  PCAS.trySettle(s.sid, "outline", "CONTINUE");
  const input = { session_id: s.sid, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } };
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
