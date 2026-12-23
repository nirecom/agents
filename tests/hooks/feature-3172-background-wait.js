#!/usr/bin/env node
// tests/hooks/feature-3172-background-wait.js
// Tests: hooks/lib/background-wait.js
// Tags: TL1, hooks, jev, background-wait, stop-guard, scope:issue-specific, pwsh-not-required
// #3172: backgroundWaitOf(entries) tells whether the turn ended while a background task it launched
// has not reported back. A launch is a user entry whose toolUseResult is async (isAsync / async_launched)
// or carries a backgroundTaskId; it pairs with a task notification (3 shapes) by tool-use-id only.
// Missing ids or no entries make it undecidable; assistant text is never read.
"use strict";

const { caseBegin, caseEnd } = require("../lib/harness");
const assert = require("node:assert");
const { test } = require("node:test");
const path = require("node:path");

const MOD = path.resolve(__dirname, "..", "..", "hooks", "lib", "background-wait.js");
const load = () => require(MOD).backgroundWaitOf;

const U = (text) => ({ type: "user", message: { role: "user", content: text } });
const A = (...content) => ({ type: "assistant", message: { role: "assistant", content } });
const T = (text) => ({ type: "text", text });
const AGENT_CALL = (id) => A({ type: "tool_use", id, name: "Agent", input: { description: "bg", prompt: "x", run_in_background: true } });
// launch(id, result): the tool_result user entry whose top-level toolUseResult marks the launch.
const launch = (id, result) => ({
  type: "user",
  message: { role: "user", content: [{ type: "tool_result", ...(id ? { tool_use_id: id } : {}), content: "Async agent launched" }] },
  toolUseResult: result,
});
const asyncAgent = (id, agentId = "a3d0001") => launch(id, { isAsync: true, status: "async_launched", agentId, description: "bg" });
const noteText = (toolUseId, taskId = "a3d0001") => ["<task-notification>", `<task-id>${taskId}</task-id>`,
  ...(toolUseId ? [`<tool-use-id>${toolUseId}</tool-use-id>`] : []), "<status>completed</status>", "</task-notification>"].join("\n");
const NOTE = {
  queue: (id, taskId) => ({ type: "queue-operation", operation: "enqueue", content: noteText(id, taskId) }),
  attachment: (id, taskId) => ({ type: "attachment", attachment: { type: "queued_command", prompt: noteText(id, taskId) } }),
  origin: (id, taskId) => ({ type: "user", origin: { kind: "task-notification" }, message: { role: "user", content: noteText(id, taskId) } }),
};
const base = (id = "toolu_bg1") => [U("run it in the background"), AGENT_CALL(id), asyncAgent(id)];

caseBegin("waiting-and-none-per-shape", "hooks/lib/background-wait.js");
test("a launch with no notification -> waiting, pending lists its tool-use-id", () => {
  const r = load()([...base(), A(T("Started it; waiting."))]);
  assert.strictEqual(r.state, "waiting");
  assert.deepStrictEqual(r.pending, ["toolu_bg1"]);
});
for (const shape of Object.keys(NOTE)) {
  test(`notification as ${shape} with the same tool-use-id -> none`, () => {
    const r = load()([...base(), A(T("Started.")), NOTE[shape]("toolu_bg1")]);
    assert.strictEqual(r.state, "none");
    assert.deepStrictEqual(r.pending, []);
  });
}
test("two launches, one reported -> waiting on the other only", () => {
  const entries = [U("go"), AGENT_CALL("toolu_a"), asyncAgent("toolu_a", "a1"), AGENT_CALL("toolu_b"), asyncAgent("toolu_b", "a2"),
    NOTE.queue("toolu_a", "a1"), A(T("One done."))];
  const r = load()(entries);
  assert.strictEqual(r.state, "waiting");
  assert.deepStrictEqual(r.pending, ["toolu_b"]);
});
test("status async_launched without isAsync is still a launch", () => {
  const r = load()([U("go"), AGENT_CALL("toolu_s"), launch("toolu_s", { status: "async_launched", agentId: "a9" })]);
  assert.strictEqual(r.state, "waiting");
});
test("a Bash backgroundTaskId is a launch", () => {
  const entries = [U("go"), A({ type: "tool_use", id: "toolu_bash", name: "Bash", input: { command: "sleep 9", run_in_background: true } }),
    launch("toolu_bash", { stdout: "", stderr: "", backgroundTaskId: "b77" })];
  assert.strictEqual(load()(entries).state, "waiting");
  assert.strictEqual(load()([...entries, NOTE.attachment("toolu_bash", "b77")]).state, "none");
});
caseEnd();

caseBegin("pairing-by-tool-use-id-only", "hooks/lib/background-wait.js");
test("same task-id but another tool-use-id -> still waiting", () => {
  const r = load()([...base(), NOTE.queue("toolu_other", "a3d0001")]);
  assert.strictEqual(r.state, "waiting");
  assert.deepStrictEqual(r.pending, ["toolu_bg1"]);
});
test("a notification quoted in assistant text is not a notification", () => {
  const r = load()([...base(), A(T(`It said:\n${noteText("toolu_bg1")}`))]);
  assert.strictEqual(r.state, "waiting");
});
test("a forked agent (status forked) is not a launch -> none", () => {
  const r = load()([U("go"), AGENT_CALL("toolu_f"), launch("toolu_f", { status: "forked", agentId: "f1" })]);
  assert.strictEqual(r.state, "none");
  assert.deepStrictEqual(r.pending, []);
});
test("no launch at all -> none", () => {
  const r = load()([U("hi"), A(T("Hello."))]);
  assert.strictEqual(r.state, "none");
  assert.deepStrictEqual(r.pending, []);
});
caseEnd();

caseBegin("undecidable", "hooks/lib/background-wait.js");
test("no entries -> undecidable", () => {
  assert.strictEqual(load()([]).state, "undecidable");
});
test("a launch without tool_use_id -> undecidable", () => {
  assert.strictEqual(load()([U("go"), AGENT_CALL("toolu_x"), asyncAgent(null)]).state, "undecidable");
});
test("a notification without <tool-use-id> -> undecidable, even next to a matched launch", () => {
  for (const shape of Object.keys(NOTE)) {
    assert.strictEqual(load()([...base(), NOTE[shape](null)]).state, "undecidable", shape);
  }
});
caseEnd();

caseBegin("table-variants", "hooks/lib/background-wait.js");
// Table-driven (skills/_shared/test-design/parser-regex-tests.md): [name, entries, state, pending?].
// Step 3 of the detail plan: pairing by tool-use-id only, in no particular order; a missing or empty id is undecidable.
const raw = (body) => ({ type: "queue-operation", operation: "enqueue", content: body });
const block = (inner) => `<task-notification>${inner}</task-notification>`;
const idTag = (s) => `<tool-use-id>${s}</tool-use-id>`;
const two = [U("go"), AGENT_CALL("toolu_a"), asyncAgent("toolu_a", "a1"), AGENT_CALL("toolu_b"), asyncAgent("toolu_b", "a2")];
const TABLE = [
  ["single-line block, no newlines", [...base(), raw(block(`<task-id>a3d0001</task-id>${idTag("toolu_bg1")}<status>completed</status>`))], "none", []],
  ["CRLF line endings inside the block", [...base(), raw(noteText("toolu_bg1").replace(/\n/g, "\r\n"))], "none", []],
  ["block surrounded by other text", [...base(), raw(`queued:\n${noteText("toolu_bg1")}\n(end)`)], "none", []],
  ["two blocks in one field report both", [...two, raw(`${noteText("toolu_a", "a1")}\n${noteText("toolu_b", "a2")}`)], "none", []],
  ["attachment content field instead of prompt", [...base(), { type: "attachment", attachment: { type: "queued_command", content: noteText("toolu_bg1") } }], "none", []],
  ["origin entry with a text-item content array", [...base(), { type: "user", origin: { kind: "task-notification" }, message: { role: "user", content: [T(noteText("toolu_bg1"))] } }], "none", []],
  ["spaces around the tool-use-id", [...base(), raw(block(`<task-id>a3d0001</task-id>${idTag("   toolu_bg1   ")}`))], "none", []],
  ["newlines around the tool-use-id", [...base(), raw(block(`<task-id>a3d0001</task-id>${idTag("\n  toolu_bg1\n")}`))], "none", []],
  ["empty tool-use-id", [...base(), raw(block(`<task-id>a3d0001</task-id>${idTag("")}`))], "undecidable"],
  ["whitespace-only tool-use-id", [...base(), raw(block(`<task-id>a3d0001</task-id>${idTag("  \n ")}`))], "undecidable"],
  ["no tool-use-id tag at all", [...base(), raw(block("<task-id>a3d0001</task-id><status>completed</status>"))], "undecidable"],
  ["task-id matches, tool-use-id differs", [...base(), raw(noteText("toolu_zzz", "a3d0001"))], "waiting", ["toolu_bg1"]],
  ["tool-use-id is a prefix of the launch id", [...base(), raw(noteText("toolu_bg", "a3d0001"))], "waiting", ["toolu_bg1"]],
  ["three launches, one not reported", [...two, AGENT_CALL("toolu_c"), asyncAgent("toolu_c", "a3"), NOTE.origin("toolu_a", "a1"), NOTE.attachment("toolu_c", "a3")], "waiting", ["toolu_b"]],
  ["notification entry before the launch entry", [U("go"), NOTE.queue("toolu_bg1"), AGENT_CALL("toolu_bg1"), asyncAgent("toolu_bg1")], "none", []],
  ["the same launch recorded twice, reported once", [...base(), asyncAgent("toolu_bg1"), NOTE.queue("toolu_bg1")], "none", []],
  ["the same launch recorded twice, unreported", [...base(), asyncAgent("toolu_bg1")], "waiting", ["toolu_bg1"]],
  ["a notification for an unknown launch only", [U("go"), NOTE.queue("toolu_ghost")], "none", []],
  ["a plain user prompt quoting a notification", [...base(), U(noteText("toolu_bg1"))], "waiting", ["toolu_bg1"]],
  ["empty backgroundTaskId is not a launch", [U("go"), launch("toolu_e", { stdout: "", backgroundTaskId: "" })], "none", []],
];
for (const [name, entries, state, pending] of TABLE) {
  test(`table: ${name} -> ${state}`, () => {
    const r = load()(entries);
    assert.strictEqual(r.state, state, `${name}: state`);
    if (pending) assert.deepStrictEqual(r.pending, pending, `${name}: pending`);
  });
}
caseEnd();

// #2935: openBackgroundTasks(entries) -> the launches of the whole transcript that are still open; it never gives up.
const open = (entries) => {
  const fn = require(MOD).openBackgroundTasks;
  assert.strictEqual(typeof fn, "function", "openBackgroundTasks is not exported");
  const r = fn(entries);
  assert.ok(Array.isArray(r), `not an array: ${JSON.stringify(r)}`);
  return r.length;
};
const bash = (id, taskId) => launch(id, { stdout: "", stderr: "", interrupted: false, backgroundTaskId: taskId });
// stopped(taskId, fails): a TaskStop call and its result, as the transcript records them.
const stopped = (taskId, fails) => [A({ type: "tool_use", id: `toolu_stop_${taskId}`, name: "TaskStop", input: { task_id: taskId } }), {
  type: "user",
  message: { role: "user", content: [{ type: "tool_result", tool_use_id: `toolu_stop_${taskId}`, content: fails ? "<tool_use_error>not running</tool_use_error>" : "{}", ...(fails ? { is_error: true } : {}) }] },
  toolUseResult: fails ? "Error: not running" : { message: `Successfully stopped task: ${taskId} (sleep 9)`, task_id: taskId, task_type: "local_bash", command: "sleep 9" },
}];
const LATER = [A(T("Started.")), U("another question"), A(T("The answer.")), U("one more")];
const OPEN_TABLE = [
  ["isAsync launch", [U("go"), launch("toolu_i", { isAsync: true, agentId: "a1" })], 1],
  ["status async_launched launch", [U("go"), launch("toolu_s", { status: "async_launched", agentId: "a1" })], 1],
  ["backgroundTaskId launch", [U("go"), bash("toolu_b", "b1")], 1],
  ["a launch of an earlier turn", [...base(), ...LATER], 1],
  ["two launches, neither reported", two, 2],
  ["one of two reported", [...two, NOTE.queue("toolu_a", "a1")], 1],
  ["the same launch recorded twice", [...base(), asyncAgent("toolu_bg1")], 1],
  ["the same task-id with another tool-use-id completes it", [...base(), NOTE.queue("toolu_other", "a3d0001")], 0],
  ["an unmatched notification is ignored", [...base(), NOTE.queue("toolu_ghost", "zzz")], 1],
  ["a notification without any id is ignored", [...base(), raw(block("<status>completed</status>"))], 1],
  ["a successful TaskStop of a Bash", [U("go"), bash("toolu_b", "b1"), ...LATER, ...stopped("b1")], 0],
  ["a successful TaskStop of an agent", [...base(), ...stopped("a3d0001")], 0],
  ["a TaskStop of another task", [...base(), ...stopped("b9")], 1],
  ["a failed TaskStop", [...base(), ...stopped("a3d0001", true)], 1],
  ["a TaskStop call without its result yet", [...base(), stopped("a3d0001")[0]], 1],
  ["a notification quoted by the assistant", [...base(), A(T(noteText("toolu_bg1")))], 1],
  ["a notification quoted in a user prompt", [...base(), U(noteText("toolu_bg1"))], 1],
  ["a forked agent and an empty backgroundTaskId are no launches", [U("go"), launch("toolu_f", { status: "forked", agentId: "f" }), bash("toolu_e", "")], 0],
  ["no launch", [U("hi"), A(T("Hello."))], 0],
  ["no entries", [], 0],
  ["malformed entries only", [null, undefined, 7, "text", {}, { type: "user" }, { type: "user", message: null }, { type: "queue-operation" }], 0],
  ["malformed entries around a launch", [null, {}, ...base(), { type: "user", toolUseResult: null }, 3], 1],
  ["not an array", null, 0],
];
for (const shape of Object.keys(NOTE)) {
  OPEN_TABLE.push([`completed by tool-use-id, ${shape}`, [...base(), ...LATER, NOTE[shape]("toolu_bg1")], 0]);
  OPEN_TABLE.push([`completed by task-id only, ${shape}`, [...base(), ...LATER, NOTE[shape](null)], 0]);
}
caseBegin("open-tasks-of-the-whole-transcript", "hooks/lib/background-wait.js");
for (const [name, entries, count] of OPEN_TABLE) {
  test(`openBackgroundTasks: ${name} -> ${count} open`, () => assert.strictEqual(open(entries), count, name));
}
caseEnd();

caseBegin("idempotence", "hooks/lib/background-wait.js");
test("idempotent: the same entries give the same verdict and the input is not mutated", () => {
  const entries = [...base(), A(T("waiting"))];
  const snap = JSON.stringify(entries);
  const a = load()(entries);
  const b = load()(entries);
  assert.deepStrictEqual(a, b);
  assert.strictEqual(JSON.stringify(entries), snap);
});
caseEnd();
