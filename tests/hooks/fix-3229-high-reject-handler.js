"use strict";
// tests/hooks/fix-3229-high-reject-handler.js
// Tests: hooks/workflow-mark/high-reject-handler.js, hooks/lib/sentinel-patterns.js, hooks/workflow-mark.js, settings.json, hooks/lib/askuser-dialog-levels.json
// Tags: TL2, hooks, sentinel, workflow-mark, concern-ledger, high-reject, user-grant, adversarial, security, regression-3229, scope:issue-specific, pwsh-not-required
// #3229 D1 S3: `echo "<<WORKFLOW_HIGH_REJECT_ACCEPTED: fmt=<format> discrim=<D> <reason>>>"` records the
// user's grant {discrim, reason} on the step that owns the format, which bin/check-high-reject-grant
// then reports. A form missing a field, an unmapped format, a reason with shell metacharacters or a
// missing session is UNAPPLIED and grants nothing. The ask rule (never allow) and the high dialog
// level guard the user approval. Handler calls run in a child process over the isolated state dir.
// TL3 gap: the ask rule's real permission prompt runs in tests/hooks/TL3-hook-merge-condition-sentinel-ask.js (RUN_TL3=on).

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const fwd = (p) => p.replace(/\\/g, "/");
const restore = isolate();
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "t3229-hr-")));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
delete process.env.CLAUDE_PROJECT_DIR;
process.on("exit", () => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const DISCRIM = "a1b2c3d4";
const sentinel = (body) => `echo "<<WORKFLOW_HIGH_REJECT_ACCEPTED: ${body}>>"`;
const good = (fmt, d, reason) => sentinel(`fmt=${fmt} discrim=${d} ${reason}`);
let n = 0;

// fixture(tag) -> sid: a v2 state with detail in flight and an open HIGH row for DISCRIM.
function fixture(tag) {
  const sid = `s-3229-hr-${tag}-${++n}`;
  const at = new Date().toISOString();
  const events = ["workflow_init", "clarify_intent", "research", "outline"].map((step, i) => ({
    kind: "step_status", step, status: "complete", provenance: "observed", origin: "test-fixture", at, seq: i + 1,
  }));
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.json`), JSON.stringify({
    version: 2, session_id: sid, created_at: at, session_start_context: { cwd: fwd(TMP), git_branch: "feature/fixture" },
    workflow_type: "wf-code", deliverable_type: "wf-code", events,
  }));
  const ctl = path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.control`);
  fs.mkdirSync(ctl, { recursive: true });
  fs.writeFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-detail.md`), "# Detail\n");
  fs.writeFileSync(path.join(ctl, "detail-plan-concern-ledger.txt"),
    `#concern-ledger-v2|detail-plan|${sid}|cycle=1\n` +
    `C1|HIGH|open|1|2|plan#s:correctness|${DISCRIM}|review-plan-codex|review-plan-codex|-|an unchecked input\n`);
  return sid;
}

const DRIVER = `"use strict";
const [, , root, sid, cmd] = process.argv;
const out = { msgs: [], unapplied: [] };
try {
  out.handled = require(root + "/hooks/workflow-mark/high-reject-handler.js").handle({
    cmd, sessionId: sid, repoCwd: process.cwd(), toolCwd: process.cwd(),
    pushMessage: (m) => out.msgs.push(String(m)), pushUnapplied: (m) => out.unapplied.push(String(m)),
  });
} catch (e) {
  out.error = String((e && e.message) || e);
}
process.stdout.write(JSON.stringify(out));
`;

// drive(sid, cmd) -> { handled, msgs, unapplied, error? } from a child process.
function drive(sid, cmd) {
  const driver = path.join(TMP, "driver.js");
  if (!fs.existsSync(driver)) fs.writeFileSync(driver, DRIVER);
  const r = spawnSync(process.execPath, [driver, fwd(ROOT), sid, cmd], { cwd: TMP, encoding: "utf8", timeout: 60000 });
  try {
    return JSON.parse(r.stdout);
  } catch (_) {
    return { error: `driver exit ${r.status}: ${(r.stderr || "").slice(0, 300)}`, msgs: [], unapplied: [] };
  }
}

// grantRc(sid, fmt, d) -> exit code of bin/check-high-reject-grant (launched through its shebang).
function grantRc(sid, fmt, d) {
  const cli = fwd(path.join(ROOT, "bin", "check-high-reject-grant"));
  const r = spawnSync("bash", ["-c", '"$0" "$@"', cli, "--session", sid, "--format", fmt, "--discrim", d],
    { cwd: TMP, encoding: "utf8", timeout: 60000 });
  return r.status;
}

const detailRecord = (sid) => {
  const st = require(path.join(ROOT, "hooks", "workflow-state")).readState(sid) || {};
  return JSON.stringify(((st.steps || {}).detail) || {});
};

caseBegin("a well-formed sentinel records the grant on the owning step", "hooks/workflow-mark/high-reject-handler.js");
test("S3: the sentinel is a strict sentinel, is applied, and check-high-reject-grant then answers 0", () => {
  const SP = require(path.join(ROOT, "hooks", "lib", "sentinel-patterns.js"));
  const cmd = good("detail-plan", DISCRIM, "user approved the reject");
  assert.strictEqual(SP.isSentinel(cmd), true, "isSentinel");
  assert.strictEqual(SP.isStrictSentinel(cmd), true, "isStrictSentinel");
  const sid = fixture("good");
  assert.notStrictEqual(grantRc(sid, "detail-plan", DISCRIM), 0, "no grant before the sentinel");
  const r = drive(sid, cmd);
  assert.ok(!r.error, `driver: ${r.error}`);
  assert.strictEqual(r.handled, true, "handled");
  assert.deepStrictEqual(r.unapplied, [], "not UNAPPLIED");
  assert.strictEqual(grantRc(sid, "detail-plan", DISCRIM), 0, "check-high-reject-grant exits 0");
  const rec = detailRecord(sid);
  assert.ok(rec.includes(DISCRIM), `the detail step record holds the discrim: ${rec}`);
  assert.ok(rec.includes("user approved the reject"), "and the reason");
  assert.notStrictEqual(grantRc(sid, "detail-plan", "ffffffff"), 0, "another discrim stays ungranted");
});
caseEnd();

caseBegin("malformed, unmapped and unsafe forms are UNAPPLIED and grant nothing", "hooks/workflow-mark/high-reject-handler.js");
test("S3: every bad form is claimed as UNAPPLIED and the grant check stays non-zero", () => {
  const bad = {
    "no payload": 'echo "<<WORKFLOW_HIGH_REJECT_ACCEPTED>>"',
    "no fmt": sentinel(`discrim=${DISCRIM} user approved`),
    "no discrim": sentinel("fmt=detail-plan user approved"),
    "no reason": sentinel(`fmt=detail-plan discrim=${DISCRIM}`),
    "unmapped format": good("bespoke-fmt", DISCRIM, "user approved"),
    "path-like format": good("../detail-plan", DISCRIM, "user approved"),
    "semicolon in reason": good("detail-plan", DISCRIM, "ok; rm -f x"),
    "dollar paren in reason": good("detail-plan", DISCRIM, "ok $(evil)"),
    "backtick in reason": good("detail-plan", DISCRIM, "ok `evil`"),
    "pipe in reason": good("detail-plan", DISCRIM, "ok | cat"),
  };
  for (const [label, cmd] of Object.entries(bad)) {
    const sid = fixture("bad");
    const r = drive(sid, cmd);
    assert.ok(!r.error, `${label}: driver: ${r.error}`);
    assert.strictEqual(r.handled, true, `${label}: handled`);
    assert.ok(r.unapplied.length > 0, `${label}: UNAPPLIED`);
    assert.notStrictEqual(grantRc(sid, "detail-plan", DISCRIM), 0, `${label}: no grant recorded`);
    assert.ok(!detailRecord(sid).includes(DISCRIM), `${label}: the step record is untouched`);
  }
});
caseEnd();

caseBegin("a chained or unrelated command and a missing session grant nothing", "hooks/workflow-mark/high-reject-handler.js");
test("S3: an unrelated command is not claimed; a chain and a missing session id grant nothing", () => {
  const sid = fixture("other");
  const other = drive(sid, 'echo "<<WORKFLOW_ABORT_ACCEPTED: r>>"');
  assert.ok(!other.error, `driver: ${other.error}`);
  assert.strictEqual(other.handled, false, "an unrelated sentinel is not claimed");
  const chained = drive(sid, `${good("detail-plan", DISCRIM, "user approved")} && rm -f x`);
  assert.ok(!chained.error, `driver: ${chained.error}`);
  assert.notStrictEqual(grantRc(sid, "detail-plan", DISCRIM), 0, "a chained form grants nothing");
  const noSid = drive("", good("detail-plan", DISCRIM, "user approved"));
  assert.ok(!noSid.error, `driver: ${noSid.error}`);
  assert.strictEqual(noSid.handled, true, "a missing session is still claimed");
  assert.ok(noSid.unapplied.length > 0, "and UNAPPLIED");
});
caseEnd();

caseBegin("the handler runs before markStepHandler", "hooks/workflow-mark.js");
test("S3: workflow-mark.js registers high-reject-handler in HANDLERS before markStepHandler", () => {
  const src = fs.readFileSync(path.join(ROOT, "hooks", "workflow-mark.js"), "utf8");
  const req = /const (\w+) = require\("\.\/workflow-mark\/high-reject-handler"\)/.exec(src);
  assert.ok(req, "high-reject-handler is required");
  const list = /const HANDLERS = \[([\s\S]*?)\];/.exec(src);
  assert.ok(list, "HANDLERS array found");
  const names = list[1].replace(/\/\/.*$/gm, "").split(/[\s,]+/).filter(Boolean);
  const at = names.indexOf(req[1]);
  assert.ok(at !== -1, `${req[1]} is in HANDLERS`);
  assert.ok(at < names.indexOf("markStepHandler"), "before markStepHandler");
});
caseEnd();

caseBegin("settings.json asks for the sentinel and never allows it", "settings.json");
test("S3: the ask list carries the rule; the allow list does not", () => {
  const rule = 'Bash(echo "<<WORKFLOW_HIGH_REJECT_ACCEPTED: *>>")';
  const perms = JSON.parse(fs.readFileSync(path.join(ROOT, "settings.json"), "utf8")).permissions || {};
  assert.ok((perms.ask || []).includes(rule), "ask carries the rule");
  assert.ok(!(perms.allow || []).some((r) => r.includes("WORKFLOW_HIGH_REJECT_ACCEPTED")), "allow does not");
});
caseEnd();

caseBegin("the high-reject dialog is registered at level high", "hooks/lib/askuser-dialog-levels.json");
test("S3: askuser-dialog-levels.json lists codex-review-loop.high-reject at level high", () => {
  const doc = JSON.parse(fs.readFileSync(path.join(ROOT, "hooks", "lib", "askuser-dialog-levels.json"), "utf8"));
  const d = (doc.dialogs || []).find((x) => x && x.id === "codex-review-loop.high-reject");
  assert.ok(d, "the dialog id is registered");
  assert.strictEqual(d.level, "high", "level high");
  assert.ok(typeof d.reason === "string" && d.reason.length > 0, "with a reason");
});
caseEnd();
