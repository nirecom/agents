"use strict";
// Tests: tests/lib/tl3-turn-transcript.js
// Tags: TL2, tl3-support, transcript-parsing, stream-json, model-routing, node-test, scope:issue-specific
// `--init-model <file>` (#3243 S9 b) prints the model of the init record of a `claude -p --output-format
// stream-json --verbose` run; TL3-harness-claude-model-pin.sh asserts on it. A file without a usable init
// record (none, no model, unreadable) is a non-zero exit with a message, never a crash or a guessed model;
// malformed lines around the init record are skipped. The existing --is-error mode is unchanged.
// TL3 gap: the fixture records copy the init shape by hand; a CLI that renames the field shows up only in
// the RUN_TL3 run of TL3-harness-claude-model-pin.sh.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "tl3-init-model-"));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const READER = path.resolve(__dirname, "..", "lib", "tl3-turn-transcript.js");
const INIT = { type: "system", subtype: "init", session_id: "s-1", model: "claude-haiku-4-5-20251001", tools: [] };
const ASSISTANT = { type: "assistant", message: { model: "claude-opus-5-5", content: [{ type: "text", text: "OK" }] } };
const RESULT = { type: "result", subtype: "success", is_error: false, result: "OK" };

let seq = 0;
function fixture(lines, eol) {
  seq += 1;
  const f = path.join(TMP, `run-${seq}.jsonl`);
  fs.writeFileSync(f, lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join(eol || "\n") + (eol || "\n"));
  return f;
}
function run(args) {
  const r = spawnSync(process.execPath, [READER, ...args], { cwd: TMP, encoding: "utf8", timeout: 30000 });
  return { rc: r.status, out: r.stdout || "", err: r.stderr || "" };
}
function assertCleanRefusal(r) {
  assert.notStrictEqual(r.rc, 0, "a missing init model must not exit 0");
  assert.strictEqual(r.out.trim(), "", "no model is guessed on stdout");
  assert.doesNotMatch(r.err, /^\s+at /m, `a message, not a stack trace: ${r.err}`);
  assert.doesNotMatch(r.err, /BAD_MODE/, "--init-model is a known mode");
}

caseBegin("init-model-prints-the-model-of-the-init-record", "tests/lib/tl3-turn-transcript.js");
test("the init record's model is printed, not the assistant message's", () => {
  const r = run(["--init-model", fixture([INIT, ASSISTANT, RESULT])]);
  assert.deepStrictEqual([r.rc, r.out.trim()], [0, "claude-haiku-4-5-20251001"]);
});
test("CRLF line ends and records before the init record do not matter", () => {
  const r = run(["--init-model", fixture([{ type: "system", subtype: "hook_started" }, INIT, RESULT], "\r\n")]);
  assert.deepStrictEqual([r.rc, r.out.trim()], [0, "claude-haiku-4-5-20251001"]);
});
test("the first init record wins over a later one", () => {
  const later = { ...INIT, model: "claude-sonnet-4-6" };
  const r = run(["--init-model", fixture([INIT, ASSISTANT, later, RESULT])]);
  assert.deepStrictEqual([r.rc, r.out.trim()], [0, "claude-haiku-4-5-20251001"]);
});
caseEnd();

caseBegin("init-model-skips-malformed-lines", "tests/lib/tl3-turn-transcript.js");
test("a malformed line before the init record and a truncated last line are skipped", () => {
  const r = run(["--init-model", fixture(["{not json", "plain text line", INIT, ASSISTANT, '{"type":"res'])]);
  assert.deepStrictEqual([r.rc, r.out.trim()], [0, "claude-haiku-4-5-20251001"]);
});
caseEnd();

caseBegin("init-model-refuses-without-a-usable-init-record", "tests/lib/tl3-turn-transcript.js");
test("no init record: non-zero exit, nothing on stdout, no crash", () => {
  assertCleanRefusal(run(["--init-model", fixture([ASSISTANT, RESULT])]));
});
test("an init record without a model: non-zero exit", () => {
  const { model: _m, ...noModel } = INIT;
  assertCleanRefusal(run(["--init-model", fixture([noModel, RESULT])]));
});
test("only malformed lines: non-zero exit", () => {
  assertCleanRefusal(run(["--init-model", fixture(["{broken", "also broken"])]));
});
test("an empty file: non-zero exit", () => {
  const f = path.join(TMP, "empty.jsonl");
  fs.writeFileSync(f, "");
  assertCleanRefusal(run(["--init-model", f]));
});
test("an unreadable (missing) file: non-zero exit", () => {
  assertCleanRefusal(run(["--init-model", path.join(TMP, "no-such-file.jsonl")]));
});
test("no file argument: non-zero exit", () => {
  assertCleanRefusal(run(["--init-model"]));
});
caseEnd();

caseBegin("existing-modes-are-unchanged", "tests/lib/tl3-turn-transcript.js");
test("--is-error still reads the --output-format json result (object or array)", () => {
  const ok = run(["--is-error", fixture([RESULT])]);
  assert.deepStrictEqual([ok.rc, ok.out.trim()], [0, "false"]);
  const bad = run(["--is-error", fixture([JSON.stringify([INIT, { ...RESULT, is_error: true }])])]);
  assert.deepStrictEqual([bad.rc, bad.out.trim()], [0, "true"]);
});
test("an unknown mode is still BAD_MODE with exit 2", () => {
  const r = run(["--no-such-mode"]);
  assert.strictEqual(r.rc, 2);
  assert.match(r.err, /BAD_MODE/);
});
caseEnd();

const SID = "aaaaaaaa-3113-4000-8000-000000000001";
const COMMAND = '"<<WORKFLOW_MARK_STEP_probe_complete>>"';
const CODE = "BG-NOTIFY-SENTINEL-NO-ECHO";
const REPO = path.join(TMP, "repo");
const OTHER_REPO = path.join(TMP, "other", "repo");
fs.mkdirSync(REPO);
fs.mkdirSync(OTHER_REPO, { recursive: true });

const bashUse = (id, command, cwd) => ({ type: "assistant", cwd: cwd || REPO, sessionId: SID,
  message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } });
const attachment = (type, toolUseID, rest, cwd) => ({ type: "attachment", cwd: cwd || REPO, sessionId: SID,
  attachment: { type, toolUseID, hookName: "PreToolUse:Bash", hookEvent: "PreToolUse", ...rest } });
const delivery = (id, text, cwd) => attachment("hook_additional_context", id, { content: ["first hook", text] }, cwd);
const NO_CWD = { type: "session-owner", sessionId: SID };

// Each entry of `transcripts` is one projects/<dir>/<sid>.jsonl of a fresh CLAUDE_CONFIG_DIR.
function hookContext(transcripts, args) {
  return readTranscripts(transcripts, ["--hook-context", ...(args || ["--sid", SID, "--cwd", REPO,
    "--command", COMMAND, "--code", CODE])]);
}
function readTranscripts(transcripts, argv) {
  const cfg = fs.mkdtempSync(path.join(TMP, "cfg-"));
  transcripts.forEach((records, i) => {
    const dir = path.join(cfg, "projects", `p${i}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${SID}.jsonl`), records.map((r) => JSON.stringify(r)).join("\n") + "\n");
  });
  const r = spawnSync(process.execPath, [READER, ...argv], { cwd: TMP, encoding: "utf8", timeout: 30000, env: { ...process.env, CLAUDE_CONFIG_DIR: cfg } });
  return { rc: r.status, out: (r.stdout || "").trim(), err: r.stderr || "" };
}

const TEXT = `A sentinel issued as the command marks nothing. [bash-guard ${CODE}]`;
const DELIVERED = [NO_CWD, bashUse("t1", COMMAND), delivery("t1", TEXT)];
const ELSEWHERE = [bashUse("t1", COMMAND, OTHER_REPO), delivery("t1", TEXT, OTHER_REPO)];
const HOOK_CONTEXT_ROWS = [
  ["the quoted command's own delivery carries the code", [DELIVERED], "delivered"],
  ["only the second of two identical commands got the code",
    [[bashUse("t1", COMMAND), bashUse("t2", COMMAND), delivery("t2", TEXT)]], "delivered"],
  ["the command ran without its quotes", [[bashUse("t1", COMMAND.slice(1, -1)), delivery("t1", TEXT)]], "no-command"],
  ["the command ran through echo", [[bashUse("t1", `echo ${COMMAND}`), delivery("t1", TEXT)]], "no-command"],
  ["no delivery record", [[bashUse("t1", COMMAND)]], "no-delivery"],
  ["a delivery for another toolUseID", [[bashUse("t1", COMMAND), bashUse("t2", "ls"), delivery("t2", TEXT)]], "no-delivery"],
  ["hook_success and hook_system_message are not deliveries", [[bashUse("t1", COMMAND),
    attachment("hook_success", "t1", { stdout: TEXT, content: TEXT }),
    attachment("hook_system_message", "t1", { content: TEXT })]], "no-delivery"],
  ["a delivery without the code", [[bashUse("t1", COMMAND), delivery("t1", "something else")]], "no-code"],
  ["no transcript at all", [], "unobservable"],
  ["the same sid recorded only in another cwd", [ELSEWHERE], "unobservable"],
  ["no record names a cwd", [[NO_CWD]], "unobservable"],
  ["two transcripts of this cwd", [DELIVERED, DELIVERED], "unobservable"],
  ["another cwd's file with the code does not stand in for this run's", [ELSEWHERE, [bashUse("t1", COMMAND)]], "no-delivery"],
];

caseBegin("hook-context-reads-the-delivery-record-of-that-command", "tests/lib/tl3-turn-transcript.js");
for (const [name, transcripts, want] of HOOK_CONTEXT_ROWS) {
  test(`--hook-context: ${name} -> ${want}`, () => {
    const r = hookContext(transcripts);
    assert.deepStrictEqual([r.rc, r.out], [0, want], r.err);
  });
}
caseEnd();

caseBegin("hook-context-refuses-incomplete-arguments", "tests/lib/tl3-turn-transcript.js");
for (const [name, args] of [["no arguments", []], ["no --code", ["--sid", SID, "--cwd", REPO, "--command", COMMAND]],
  ["a sid that is a path", ["--sid", "../x", "--cwd", REPO, "--command", COMMAND, "--code", CODE]]]) {
  test(`--hook-context with ${name}: exit 2, nothing on stdout`, () => {
    const r = hookContext([DELIVERED], args);
    assert.deepStrictEqual([r.rc, r.out], [2, ""]);
    assert.match(r.err, /--hook-context/);
  });
}
caseEnd();

// Record shape taken from a transcript CLI 2.1.353 wrote for `claude -p --agent complexity-judge`.
const agentSetting = (name, sid) => ({ type: "agent-setting", agentSetting: name, sessionId: sid || SID });
const turn = (cwd) => ({ type: "user", cwd: cwd || REPO, sessionId: SID, message: { role: "user", content: "hi" } });
const JUDGE = "complexity-judge";
const SESSION_AGENT_ROWS = [
  ["the session's own record", [[agentSetting(JUDGE), turn()]], JUDGE],
  ["another agent is reported as itself", [[agentSetting("Explore"), turn()]], "Explore"],
  ["the same record repeated", [[agentSetting(JUDGE), turn(), agentSetting(JUDGE)]], JUDGE],
  ["no agent record", [[turn()]], null],
  ["records that disagree", [[agentSetting(JUDGE), turn(), agentSetting("Explore")]], null],
  ["a record of another session", [[agentSetting(JUDGE, "other-sid"), turn()]], null],
  ["a record without a name", [[agentSetting(undefined), turn()]], null],
  ["an agent only dispatched by the Agent tool", [[turn(), { ...turn(), toolUseResult: { agentType: JUDGE } }]], null],
  ["the same sid recorded only in another cwd", [[agentSetting(JUDGE), turn(OTHER_REPO)]], null],
  ["no transcript at all", [], null],
];

caseBegin("session-agent-reads-the-cli-agent-setting-record", "tests/lib/tl3-turn-transcript.js");
for (const [name, transcripts, want] of SESSION_AGENT_ROWS) {
  test(`--session-agent: ${name} -> ${want === null ? "refused" : want}`, () => {
    const r = readTranscripts(transcripts, ["--session-agent", "--sid", SID, "--cwd", REPO]);
    assert.deepStrictEqual([r.rc, r.out], want === null ? [2, ""] : [0, want], r.err);
    if (want === null) assert.match(r.err, /^--session-agent: no single agent-setting record/);
  });
}
test("--session-agent without --cwd: exit 2, nothing on stdout", () => {
  const r = readTranscripts([[agentSetting(JUDGE), turn()]], ["--session-agent", "--sid", SID]);
  assert.deepStrictEqual([r.rc, r.out], [2, ""]);
});
caseEnd();
