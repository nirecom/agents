"use strict";
// Tests: hooks/user-prompt-submit-pm-spawn.js, hooks/deny-llm-pm-command.js, hooks/pm-session/names.js, settings.json
// Tags: TL2, scope:issue-specific, issue-3380, session-spawn, pm-session, user-prompt-submit, hook-guard
// lang-check: ignore -- the Japanese theme typed after /pm-spawn is the input under test.
// #3380: only the user's own `/pm-spawn` starts a PM session. The hook runs from the throwaway checkout of
// tests/bin/feature-3380-spawn-cli/fixture.js with a stub `claude`; the model's Skill call is denied.
// TL3 gap: that a typed /pm-spawn reaches the hook in a real Claude Code (terminal, VS Code), and its 10 s limit.
// Closest-to-action mitigation: the settings.json registration is read here; check i of issue #3380 is by hand.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../bin/feature-3380-spawn-cli/fixture");
const { parsePmInitArgs } = require("../../hooks/lib/session-name");

const { P } = F;
const restore = isolate();
const W = F.makeWorld();
after(() => { W.dispose(); restore(); });

const SID = P.uuid(3380);
const HOOK_TIMEOUT_MS = 10000;

// submit(c, prompt) -> the run, plus `note`: the text the hook adds to the conversation ("" for none).
function submit(c, prompt, o = {}) {
  const input = JSON.stringify({ session_id: SID, hook_event_name: "UserPromptSubmit", cwd: W.proj, prompt });
  const from = Date.now();
  const r = c.run("hooks/user-prompt-submit-pm-spawn.js", [], Object.assign({ input, env: { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: SID } }, o));
  r.ms = Date.now() - from;
  assert.strictEqual(r.code, 0, `a prompt must never be blocked: ${r.all}`);
  const h = (r.out.trim() ? JSON.parse(r.out) : {}).hookSpecificOutput || {};
  if (h.additionalContext) assert.strictEqual(h.hookEventName, "UserPromptSubmit");
  r.note = h.additionalContext || "";
  return r;
}
function assertNothingStarted(c, r, says) {
  assert.strictEqual(c.calls().length, 0, "claude was called");
  assert.deepStrictEqual(c.reservations(), [], "a reservation is left");
  assert.deepStrictEqual(c.spawnFiles(), [], "a settings file is left");
  if (says) assert.match(r.note, says);
}

const THEME = "調査 & \"報告\"  $(x) `y` %PATH% 'q' !^ \\";
caseBegin("pm-spawn-hook-starts", "hooks/user-prompt-submit-pm-spawn.js");
for (const [label, prompt] of [
  ["bare", `/pm-spawn Ops #12 ${THEME}`],
  ["wrapped", P.wrapped("pm-spawn", `Ops #12 ${THEME}`)],
  ["bare with empty lines after it", `/pm-spawn Ops #12 ${THEME}\n\n  \n`],
  ["bare behind an IDE wrapper of two lines", `<ide_opened_file>one\ntwo</ide_opened_file>\n/pm-spawn Ops #12 ${THEME}`],
]) {
  test(`${label}: one start, the theme in one argument, the result in the context`, () => {
    const c = W.fresh();
    const r = submit(c, prompt);
    const call = c.only();
    assert.deepStrictEqual(parsePmInitArgs(F.promptOf(call).replace(/^\/pm-init /, "")), { name: "Ops", refs: [{ number: 12 }], objective: THEME });
    assert.ok(r.note.includes(`claude attach ${call.id}`), r.note);
    assert.strictEqual(c.reservations().length, 1);
    assert.strictEqual(c.reservations()[0].spawn.short_id, call.id);
  });
}
caseEnd();

caseBegin("pm-spawn-hook-other-prompts", "hooks/user-prompt-submit-pm-spawn.js");
for (const [label, prompt] of [
  ["another command", "/pm-init Ops #12"],
  ["a mention in prose", "please run /pm-spawn Ops later"],
  ["the command on the second line", "hello\n/pm-spawn Ops"],
  ["a message from another session", P.crossSession("/pm-spawn Ops")],
  ["a wrapped command in a message from another session", P.crossSession(P.wrapped("pm-spawn", "Ops"))],
]) {
  test(`${label} starts nothing and adds nothing`, () => {
    const c = W.fresh();
    const r = submit(c, prompt);
    assertNothingStarted(c, r);
    assert.strictEqual(r.note, "");
  });
}
test("a prompt whose head cannot be read starts nothing and says to type the command again", () => {
  const c = W.fresh();
  assertNothingStarted(c, submit(c, "<ide_opened_file>x\n/pm-spawn Ops"), /\/pm-spawn/);
});
caseEnd();

caseBegin("pm-spawn-hook-refusals", "hooks/user-prompt-submit-pm-spawn.js");
for (const [label, prompt] of [
  ["a bare theme of two lines", "/pm-spawn Ops one\ntwo"],
  ["a bare second line after an empty one", "/pm-spawn Ops one\n\ntwo"],
  ["a wrapped theme of two lines", P.wrapped("pm-spawn", "Ops one\ntwo")],
  ["no name", "/pm-spawn"],
]) {
  test(`${label} is refused before the reservation, with the reason`, () => {
    const c = W.fresh();
    assertNothingStarted(c, submit(c, prompt), /\S/);
  });
}
test("a refusal of the checks reaches the user: an untrusted folder", () => {
  const c = W.fresh({ trust: [] });
  assertNothingStarted(c, submit(c, "/pm-spawn Ops"), /trust/i);
});
caseEnd();

caseBegin("pm-spawn-hook-time", "hooks/user-prompt-submit-pm-spawn.js");
test("with 9 of its 10 seconds gone the hook refuses as busy, before the reservation", () => {
  const c = W.fresh();
  assertNothingStarted(c, submit(c, "/pm-spawn Ops", { uptimeS: 9 }), /busy/);
});
test("a reservation lock held by another process ends in a refusal inside the limit", () => {
  const c = W.fresh();
  c.seedReservations([]);
  fs.writeFileSync(`${c.reservationFile}.lock`, `${process.pid}.0badf00d`);
  const r = submit(c, "/pm-spawn Ops");
  assertNothingStarted(c, r, /\S/);
  assert.ok(r.ms < HOOK_TIMEOUT_MS, `${r.ms} ms`);
});
test("a claude that does not return ends as launch-unconfirmed inside the limit, with the name shown", () => {
  const c = W.fresh();
  c.control({ mode: "hang" });
  const r = submit(c, "/pm-spawn Ops");
  assert.ok(r.ms < HOOK_TIMEOUT_MS, `${r.ms} ms`);
  assert.match(r.note, /launch-unconfirmed/);
  assert.ok(r.note.includes(F.opt(c.only().argv, "-n", "--name")), r.note);
  assert.strictEqual(c.reservations().length, 1);
});
caseEnd();

function skill(name) {
  const c = W.fresh();
  const r = c.run("hooks/deny-llm-pm-command.js", [], { input: JSON.stringify({ session_id: SID, hook_event_name: "PreToolUse", tool_name: "Skill", tool_input: { skill: name } }) });
  assert.strictEqual(r.code, 0, r.all);
  return r.out.trim() ? JSON.parse(r.out) : null;
}
caseBegin("pm-spawn-hook-skill-denied", "hooks/deny-llm-pm-command.js");
test("the model's /pm-spawn is denied in every spelling, and the text sends it to the user", () => {
  for (const name of ["pm-spawn", "/pm-spawn", "plugin:pm-spawn", "PM-Spawn"]) {
    const d = skill(name);
    assert.strictEqual(d && d.decision, "block", name);
    assert.strictEqual(d.hookSpecificOutput.permissionDecision, "deny");
    assert.match(d.reason, /user/i);
    assert.ok(d.reason.includes("/pm-spawn"), d.reason);
  }
});
test("/pm-init stays denied as before; wf-spawn and resume-session pass", () => {
  assert.ok(skill("pm-init").reason.includes("[pm-session] op=init"));
  for (const name of ["wf-spawn", "resume-session"]) assert.strictEqual(skill(name), null, name);
});
caseEnd();

caseBegin("pm-spawn-hook-names", "hooks/pm-session/names.js");
test("pm-spawn is a user-only spawn skill and no PM state command", () => {
  const N = P.load("hooks/pm-session/names.js");
  assert.deepStrictEqual(N.USER_ONLY_SPAWN_SKILLS, ["pm-spawn"]);
  assert.ok(!N.NAMES.includes("pm-spawn"));
  assert.ok(!N.PM_STATE_SKILLS.includes("pm-spawn"));
});
caseEnd();

caseBegin("pm-spawn-hook-registered", "settings.json");
test("settings.json runs the hook on UserPromptSubmit, once, with its 10 s", () => {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(P.ROOT, "settings.json"), "utf8"));
  const where = Object.entries(hooks).flatMap(([event, list]) => list.flatMap((e) => (e.hooks || [])
    .filter((h) => String(h.command).includes("user-prompt-submit-pm-spawn.js")).map((h) => ({ event, command: h.command, timeout: h.timeout }))));
  assert.deepStrictEqual(where, [{ event: "UserPromptSubmit", command: "node \"$AGENTS_MAIN_ROOT/hooks/user-prompt-submit-pm-spawn.js\"", timeout: 10 }]);
});
caseEnd();
