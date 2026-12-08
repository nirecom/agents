"use strict";
// tests/hooks/feature-2942-pm-session-harness-task-notification.js
// Tests: hooks/pm-session/writer.js, hooks/lib/typed-slash-command.js, hooks/lib/leading-wrapper.js, hooks/user-prompt-submit-issue-title/title.js
// Tags: TL1, TL2, scope:issue-specific, issue-2942, pm-session, user-prompt-submit, task-notification, fail-safe, table-driven
// #2942 reopen: in a PM session the harness's <task-notification> prompt, and an unknown leading tag with no
// line-head PM command name, pass the PM writer gate; an unknown tag before a line-head PM command and an
// unclosed wrapper stay refused. A /pm-add line inside a task-notification body is never executed.
// The task-notification forms come from tests/lib/fixtures/recorded-task-notification.json.
// TL3 gap: a live UserPromptSubmit carrying a harness task-notification in a running PM session is not driven;
// the writer and title.respond run in process against a fixture state store and a fake gh.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const assert = require("node:assert");
const { test, after } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const P = require("../lib/pm-state-fixture");

const restore = isolate();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pm-tasknotif-"));
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); restore(); });

const writer = () => P.load("hooks/pm-session/writer.js");
const WRITER_PATH = path.join(P.ROOT, "hooks", "pm-session", "writer.js");
const title = () => require(path.join(P.ROOT, "hooks", "user-prompt-submit-issue-title", "title.js"));
let n = 0x29420900;
const freshSid = () => P.uuid(n++);
const DEPS = { now: () => Date.parse("2026-12-08T00:00:00.000Z"), fetchTitle: () => null, spawnSync: () => ({ status: 1, stdout: "", stderr: "offline" }) };
const call = (sid, prompt) => writer().runPmWriter({ session_id: sid, prompt, cwd: tmp }, DEPS) || {};
const isRefusal = (r) => typeof r.block === "string" && /\[pm-session\]/.test(r.block) && r.block.length > "[pm-session]".length + 5;

const TN_AGENT = P.recordedTaskNotification("agent");
const TN_COMMAND = P.recordedTaskNotification("command");
const U = "<foo_bar>x</foo_bar>";

// [label, prompt, verdict] — the five input kinds (A task-notification, B unknown tag + line-head PM command,
// C unknown tag without one, D unclosed wrapper, E plain typed command) at the gate of a PM session.
const GATE = [
  ["A recorded agent task-notification", TN_AGENT, "pass"],
  ["A recorded background-command task-notification", TN_COMMAND, "pass"],
  ["A task-notification whose body carries a line-head /pm-add", P.taskNotification("done\n/pm-add #10901 reason"), "pass"],
  ["A task-notification whose body carries /pm-init", P.taskNotification("/pm-init PM-evil #10902"), "pass"],
  ["A /pm-add on the line after the closing tag", `${TN_AGENT}\n/pm-add #10906 reason`, "pass"],
  ["A /pm-add directly after the closing tag", `${TN_AGENT}/pm-add #10906 reason`, "pass"],
  ["B unknown tag + line-head /pm-add", `${U}\n/pm-add #10903`, "refused"],
  ["B unknown tag + indented /pm-remove", `${U}\n  /pm-remove #10903`, "refused"],
  ["C unknown tag + prose", `${U}\nplease continue`, "pass"],
  ["C unknown tag + a mid-line mention of /pm-add", `${U}\nplease run /pm-add later`, "pass"],
  ["D unclosed system-reminder", "<system-reminder>never closed\nplease continue", "refused"],
  ["D unclosed pasted_content carrying /pm-add", "<pasted_content id=\"1\">\n/pm-add #10904\n", "refused"],
];

caseBegin("writer-gate-pm-session-prompt-kinds", "hooks/pm-session/writer.js");
for (const [label, prompt, verdict] of GATE) {
  test(`PM session + ${label} -> ${verdict}, pm unchanged`, () => {
    const sid = freshSid();
    P.seedPm(sid, P.pm({ tag: "PM-tn1", issues: [10900] }));
    const before = P.readPm(sid);
    const r = call(sid, prompt);
    if (verdict === "pass") assert.deepStrictEqual(r, {}, JSON.stringify(r));
    else assert.ok(isRefusal(r), JSON.stringify(r));
    assert.deepStrictEqual(P.readPm(sid), before, "the prompt changed the PM state");
  });
}
test("non-PM session + task-notification -> passes, no pm key", () => {
  const sid = freshSid();
  P.seedState(sid);
  assert.deepStrictEqual(call(sid, P.taskNotification("done\n/pm-add #10905")), {});
  assert.strictEqual(P.readPm(sid), undefined);
});
test("B refusal names the PM session and the unknown-leading-tag reason, and says to retype without the wrapper", () => {
  const sid = freshSid();
  P.seedPm(sid, P.pm({ tag: "PM-tn2", issues: [10907] }));
  const r = call(sid, `${U}\n/pm-add #10907`);
  assert.ok(isRefusal(r), JSON.stringify(r));
  assert.match(r.block, /PM session PM-tn2/, r.block);
  assert.ok(r.block.includes("unknown-leading-tag:foo_bar"), r.block);
  assert.match(r.block, /retype the prompt without the wrapper/i, r.block);
});
caseEnd();

// The same prompts through the full writer (fake gh, o/r checkout): plain /pm-add (E) is the positive control
// that the state does change; the task-notification and unknown-tag forms leave it untouched.
const X = require("../lib/pm-s3-fixture");
const { G } = X;
const DONE = { version: 1, local_done_at: "2026-12-01T00:00:00.000Z", notes_done_at: "2026-12-01T00:00:00.000Z", done_at: "2026-12-01T00:00:00.000Z" };
const iso = (fn) => () => X.F.alone(() => {
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, "pm-id-migration.json"), JSON.stringify(DONE));
  try { return fn(); } finally { G.mode(null); }
});
let xN = 0;
const seedMe = (issues) => { const s = P.uuid(0x29420a00 + (++xN)); X.F.seedNamed(s, `PM-tn${xN}`, { issues }); return s; };
const nums = (sid) => P.readPm(sid).issues.map((i) => i.number);

caseBegin("writer-not-executed-in-task-notification", "hooks/pm-session/writer.js");
test("E plain typed /pm-add appends the issue (positive control)", iso(() => {
  const me = seedMe([10910]);
  G.setMap({});
  const r = X.write(me, "/pm-add #10911 reason");
  assert.ok(!r.block && !r.threw && typeof r.context === "string", JSON.stringify(r));
  assert.deepStrictEqual(nums(me), [10910, 10911]);
}));
for (const [label, prompt, verdict] of [
  ["A task-notification carrying a line-head /pm-add", P.taskNotification("done\n/pm-add #10912 reason"), "pass"],
  ["A task-notification carrying the wrapped /pm-add form", P.taskNotification(P.wrapped("pm-add", "#10912 reason")), "pass"],
  ["A /pm-add on the line after the closing tag", `${TN_AGENT}\n/pm-add #10912 reason`, "pass"],
  ["A /pm-add directly after the closing tag", `${TN_AGENT}/pm-add #10912 reason`, "pass"],
  ["B unknown tag + line-head /pm-add", `${U}\n/pm-add #10912 reason`, "refused"],
  ["C unknown tag + prose", `${U}\nplease continue`, "pass"],
]) {
  test(`${label} -> ${verdict}; /pm-add is not executed`, iso(() => {
    const me = seedMe([10910]);
    G.setMap({});
    const before = P.readPm(me);
    const r = X.write(me, prompt);
    assert.ok(!r.threw, JSON.stringify(r));
    if (verdict === "pass") assert.ok(!r.block && !r.context && !r.notice, JSON.stringify(r));
    else assert.ok(isRefusal(r), JSON.stringify(r));
    assert.deepStrictEqual(P.readPm(me), before, "the PM state changed");
  }));
}
caseEnd();

// respond() with a writer that throws: the stand-in replaces runPmWriter on the cached module object.
function withThrowingWriter(fn) {
  const mod = require(WRITER_PATH);
  const orig = mod.runPmWriter;
  mod.runPmWriter = () => { throw new Error("writer exploded"); };
  try { return fn(); } finally { mod.runPmWriter = orig; }
}
caseBegin("respond-throwing-writer-task-notification", "hooks/user-prompt-submit-issue-title/title.js");
for (const [label, prompt, verdict] of [
  ["A recorded agent task-notification", TN_AGENT, "pass"],
  ["A task-notification carrying a line-head /pm-add", P.taskNotification("done\n/pm-add #10920"), "pass"],
  ["B unknown tag + line-head /pm-add", `${U}\n/pm-add #10920`, "refused"],
  ["C unknown tag + prose", `${U}\nplease continue`, "pass"],
]) {
  test(`${label} + throwing writer -> ${verdict}`, () => {
    const r = withThrowingWriter(() => title().respond({ session_id: freshSid(), prompt, cwd: tmp }, DEPS));
    if (verdict === "pass") assert.ok(!r.block, JSON.stringify(r));
    else {
      assert.ok(isRefusal(r), JSON.stringify(r));
      assert.strictEqual(r.title, null);
    }
  });
}
caseEnd();
