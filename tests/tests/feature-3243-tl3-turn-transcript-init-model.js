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
