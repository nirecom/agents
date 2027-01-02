"use strict";
// Tests: skills/resume-session/scripts/resume-session-driver.js, hooks/gate-session-handover/downstream.js, hooks/gate-session-handover.js
// Tags: TL2, scope:issue-specific, issue-3334, session-handover
//
// #3334: the first turn of a session-downstream under its own gate. Every call the takeover prescribes has to pass the
// gate that is on before the ticket is established, so the prescription may not ask for a file.
// TL3 gap: a real `claude --bg` session that follows the printed directives, and the EnterWorktree tool itself.
// Closest-to-action mitigation: the real driver and detect command answer, and their own lines go to the gate process.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../lib/session-handover-fixture");
const H = require("../skills/feature-3331-drivers/harness");

after(F.cleanup);

const DRIVER = "skills/resume-session/scripts/resume-session-driver.js";

// handover(o) -> a session-upstream at o.cwd and the session-downstream whose ticket is not established yet.
function handover(o = {}) {
  const cwd = o.cwd || F.REPO;
  const up = F.workflowAt("docs", { cwd, worktree: o.cwd });
  const sid = F.workflowAt("workflow_init");
  const { attachId } = F.launched(sid);
  const id = F.putTicket({ upstream: { sid: up, cwd, checkout: cwd }, downstream: { sid, attach_id: attachId } }, { issuedAt: Date.now() }).ticket_id;
  F.putControl(sid, { as_downstream: id });
  return { up, sid, id };
}
function linkedWorktree(name) {
  const wt = F.P.fwd(path.join(F.TMP, name));
  F.git(F.REPO, "worktree", "add", "-q", "-b", name, wt);
  return wt;
}
function drive(sid, args) {
  const r = F.node(DRIVER, args, { env: { CLAUDE_CODE_SESSION_ID: sid } });
  return Object.assign(H.parse(r.out), r, { show: `exit ${r.code}\n${r.out}${r.err}` });
}
const argsOf = ({ up, sid, id }) => ["--at", "ticket", "--session", sid, "--result", `${up}:${id}`];

// through(sid, tool, input) -> the reason of the registered gate, or null when the call goes through.
function through(sid, tool_name, tool_input) {
  const r = F.node("hooks/gate-session-handover.js", [], { input: { session_id: sid, cwd: F.REPO, hook_event_name: "PreToolUse", tool_name, tool_input } });
  assert.strictEqual(r.code, 0, r.err);
  if (!r.out.trim()) return null;
  assert.strictEqual(r.json.hookSpecificOutput.permissionDecision, "deny", r.out);
  return r.json.reason;
}
const allowed = (sid, tool, input) => assert.strictEqual(through(sid, tool, input), null, JSON.stringify(input));
const printedCall = (r) => r.steps.map((s) => /^Then run: (node .+)$/.exec(s)).filter(Boolean).map((m) => m[1]);

// assertNoFileAsked(r): nothing printed takes a file from the model.
function assertNoFileAsked(r) {
  for (const l of r.lines) assert.ok(!/--input\b|<file\b/.test(l), `a file is asked for: ${l}`);
}
function assertAdopts(h, r) {
  H.assertAction(r, "run");
  assertNoFileAsked(r);
  assert.ok(r.cmds[0] && r.cmds[0].command.includes("resume-session-detect") && r.cmds[0].command.includes(h.up) && r.cmds[0].command.includes(h.id), r.show);
  assert.ok(r.cmds.some((c) => c.command.includes("pm-instructions")), r.show);
  for (const c of r.cmds) allowed(h.sid, "Bash", { command: c.command });
}
// assertHeld(sid): the gate is still on, for a file of the repository and for any other.
function assertHeld(sid) {
  for (const file of [path.join(F.REPO, "a.js"), path.join(F.TMP, "input.json"), path.join(process.env.WORKFLOW_PLANS_DIR, "input.json")]) {
    for (const tool of ["Write", "Edit"]) assert.ok(through(sid, tool, { file_path: file }), `${tool} ${file} passed`);
  }
}

caseBegin("takeover-by-result", "skills/resume-session/scripts/resume-session-driver.js");
test("--at ticket --result <from>:<ticket> prints the adoption, and changes no ticket", () => {
  const h = handover();
  const before = fs.readFileSync(F.ticketFile(h.id), "utf8");
  const r = drive(h.sid, argsOf(h));
  H.assertAction(r, "run");
  assert.strictEqual(r.kv.CLASSIFICATION, "main-worktree", r.show);
  assert.strictEqual(fs.readFileSync(F.ticketFile(h.id), "utf8"), before);
});
test("for a live linked worktree it asks to enter that worktree first", () => {
  const cwd = linkedWorktree("takeover-enter");
  const h = handover({ cwd });
  const r = drive(h.sid, argsOf(h));
  H.assertAction(r, "enter");
  assert.strictEqual(H.norm(r.kv.WORKTREE_PATH), H.norm(cwd));
  assert.deepStrictEqual(r.cmds, [], r.show);
});
caseEnd();

caseBegin("takeover-refused-forms", "skills/resume-session/scripts/resume-session-driver.js");
// The valid form first: without it every row would pass on a driver that refuses all.
test("the valid form is the control of the refused ones", () => {
  const h = handover();
  H.assertAction(drive(h.sid, argsOf(h)), "run");
});
const FORMS = {
  "no --result": () => [],
  "no colon": (h) => ["--result", h.up],
  "no session id": (h) => ["--result", `:${h.id}`],
  "a session id that is a path": (h) => ["--result", `../x:${h.id}`],
  "a session id that is an option": (h) => ["--result", `--list:${h.id}`],
  "a session id that is a substitution": (h) => ["--result", `$(id):${h.id}`],
  "no ticket id": (h) => ["--result", `${h.up}:`],
  "a ticket id that is no id": (h) => ["--result", `${h.up}:7`],
  "a ticket id that is a path": (h) => ["--result", `${h.up}:../${h.id}`],
  "text after the ticket id": (h) => ["--result", `${h.up}:${h.id}:x`],
  "a line break after the ticket id": (h) => ["--result", `${h.up}:${h.id}\nx`],
  "--input in place of --result": (h) => ["--input", inputFile(h)],
  "--input beside --result": (h) => ["--result", `${h.up}:${h.id}`, "--input", inputFile(h)],
};
function inputFile(h) {
  const file = path.join(F.TMP, `input-${h.sid}.json`);
  fs.writeFileSync(file, JSON.stringify({ from: h.up, ticket: h.id }));
  return file;
}
for (const [name, form] of Object.entries(FORMS)) {
  test(`refused: ${name}`, () => {
    const h = handover();
    const r = drive(h.sid, ["--at", "ticket", "--session", h.sid, ...form(h)]);
    assert.deepStrictEqual(r.cmds, [], r.show);
    if (r.code === 0) return H.assertHalt(r, "blocked");
    assert.deepStrictEqual([r.code, r.out], [2, ""], r.show);
    return assert.ok(r.err.trim());
  });
}
caseEnd();

caseBegin("takeover-through-the-gate", "hooks/gate-session-handover/downstream.js");
test("a takeover in place: each prescribed call passes the gate, a file edit does not", () => {
  const h = handover();
  assertHeld(h.sid);
  allowed(h.sid, "Skill", { skill: "resume-session", args: `--from ${h.up} --ticket ${h.id}` });
  allowed(h.sid, "Bash", { command: `node "$AGENTS_MAIN_ROOT/${DRIVER}" ${argsOf(h).join(" ")}` });
  assertAdopts(h, drive(h.sid, argsOf(h)));
  assertHeld(h.sid);
});
test("a takeover by way of a linked worktree: the same, with the printed second driver call", () => {
  const cwd = linkedWorktree("takeover-flow");
  const h = handover({ cwd });
  const r = drive(h.sid, argsOf(h));
  H.assertAction(r, "enter");
  assertNoFileAsked(r);
  allowed(h.sid, "EnterWorktree", { path: r.kv.WORKTREE_PATH });
  const [next, ...more] = printedCall(r);
  assert.ok(next && more.length === 0, r.show);
  allowed(h.sid, "Bash", { command: next });
  const [, rel, args] = /^node "\$AGENTS_MAIN_ROOT\/([^"]+)" (.+)$/.exec(next);
  assert.strictEqual(rel, DRIVER);
  assertAdopts(h, drive(h.sid, args.split(" ")));
  assertHeld(h.sid);
});
caseEnd();

caseBegin("takeover-gate-registered", "hooks/gate-session-handover.js");
test("the gate process holds the edit tools before the establishment and lets them go after it", () => {
  const h = handover();
  assertHeld(h.sid);
  F.putTicket(Object.assign(F.getTicket(h.id), { status: "established" }), { open: false });
  allowed(h.sid, "Write", { file_path: path.join(F.REPO, "a.js") });
});
caseEnd();
