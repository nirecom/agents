"use strict";
// tests/bin/feature-3342-session-model.js
// Tests: bin/lib/session-model.js, hooks/lib/transcript-reader.js
// Tags: TL1, bin, issue-create, issue-review, session-model, transcript, table-driven, scope:issue-specific, pwsh-not-required
// #3342: which model family a session runs on and where that was read, and the family its Anthropic
// reviewer gets. Transcripts are fixtures under CLAUDE_TRANSCRIPT_BASE_DIR.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
const ROOT = path.resolve(__dirname, "..", "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3342-model-"));
const PROJECT = path.join(TMP, "transcripts", "example-project");
fs.mkdirSync(PROJECT, { recursive: true });
const SAVED_BASE = process.env.CLAUDE_TRANSCRIPT_BASE_DIR;
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts");
after(() => {
  if (SAVED_BASE === undefined) delete process.env.CLAUDE_TRANSCRIPT_BASE_DIR;
  else process.env.CLAUDE_TRANSCRIPT_BASE_DIR = SAVED_BASE;
  fs.rmSync(TMP, { recursive: true, force: true });
  restore();
});

// Loaded inside each test: while the module is absent, every test fails with its name.
const lib = () => require(path.join(ROOT, "bin", "lib", "session-model.js"));
const state = () => require(path.join(ROOT, "hooks", "workflow-state"));

let seq = 0;
const newSid = () => `f3342-model-${++seq}`;
const transcriptOf = (sid) => path.join(PROJECT, `${sid}.jsonl`);
const says = (model) => JSON.stringify({ type: "assistant", message: { role: "assistant", model, content: [{ type: "text", text: "ok" }] } });
const asks = (text) => JSON.stringify({ type: "user", message: { role: "user", content: text } });
function record(sid, id) {
  const got = state().recordSessionModel(sid, { id, source: "transcript" });
  assert.strictEqual(got.recorded, true, "premise: the session start recorded the model");
}

const OPUS = "claude-opus-5-20260101";
const SONNET = "claude-sonnet-5-20260101";
const HAIKU = "claude-haiku-5-20260101";
const SYNTHETIC = "<synthetic>";

caseBegin("latest-real-answer-names-the-model", "bin/lib/session-model.js");
test("latest-real-answer-names-the-model: the newest assistant entry that is not synthetic wins over the recorded start", () => {
  const TABLE = [
    ["one answer", [asks("hi"), says(OPUS)], "opus"],
    ["the model changed mid-session", [says(OPUS), asks("go on"), says(SONNET)], "sonnet"],
    ["changed the other way", [says(SONNET), asks("go on"), says(OPUS)], "opus"],
    ["haiku", [says(HAIKU)], "haiku"],
    ["a synthetic entry last", [says(OPUS), says(SYNTHETIC)], "opus"],
    ["several synthetic entries over more than one turn", [says(SONNET), says(SYNTHETIC), asks("again"), says(SYNTHETIC)], "sonnet"],
    ["a later user entry that carries a model name", [says(SONNET), asks("use claude-opus-5 please")], "sonnet"],
    ["a broken last line", [says(OPUS), "{\"type\":\"assistant\",\"mess"], "opus"],
    ["an assistant entry without a model", [says(OPUS), JSON.stringify({ type: "assistant", message: { content: [] } })], "opus"],
  ];
  for (const [name, lines, family] of TABLE) {
    const sid = newSid();
    record(sid, family === "haiku" ? OPUS : HAIKU);
    fs.writeFileSync(transcriptOf(sid), `${lines.join("\n")}\n`);
    assert.deepStrictEqual(lib().sessionModelOf(sid), { family, source: "transcript" }, name);
  }
});
caseEnd();

caseBegin("session-start-record-is-the-fallback", "bin/lib/session-model.js");
test("session-start-record-is-the-fallback: no usable transcript falls back to the recorded model, then to unknown", () => {
  const TRANSCRIPTS = [
    ["no transcript", () => {}],
    ["an empty transcript", (p) => fs.writeFileSync(p, "")],
    ["a transcript that cannot be read as a file", (p) => fs.mkdirSync(p)],
    ["only synthetic answers", (p) => fs.writeFileSync(p, `${asks("hi")}\n${says(SYNTHETIC)}\n`)],
    ["no assistant entry", (p) => fs.writeFileSync(p, `${asks("hi")}\n`)],
  ];
  for (const [name, put] of TRANSCRIPTS) {
    const known = newSid();
    put(transcriptOf(known));
    record(known, OPUS);
    assert.deepStrictEqual(lib().sessionModelOf(known), { family: "opus", source: "session-start" }, `${name}, recorded at start`);
    const blank = newSid();
    put(transcriptOf(blank));
    assert.deepStrictEqual(lib().sessionModelOf(blank), { family: "unknown", source: "unknown" }, `${name}, no record either`);
  }
});
test("the transcript of another session is not read", () => {
  const sid = newSid();
  fs.writeFileSync(transcriptOf(`${sid}-other`), `${says(OPUS)}\n`);
  assert.deepStrictEqual(lib().sessionModelOf(sid), { family: "unknown", source: "unknown" });
});
caseEnd();

caseBegin("unknown-model-string-is-unknown", "bin/lib/session-model.js");
test("unknown-model-string-is-unknown: a name of no known family is not guessed", () => {
  for (const model of ["claude-fable-9", "some-other-vendor-model", ""]) {
    const sid = newSid();
    fs.writeFileSync(transcriptOf(sid), `${says(model)}\n`);
    assert.strictEqual(lib().sessionModelOf(sid).family, "unknown", JSON.stringify(model));
  }
  const started = newSid();
  record(started, "claude-fable-9");
  assert.strictEqual(lib().sessionModelOf(started).family, "unknown", "recorded at session start");
});
caseEnd();

caseBegin("only-an-opus-session-gets-a-sonnet-reviewer", "bin/lib/session-model.js");
test("only-an-opus-session-gets-a-sonnet-reviewer", () => {
  const TABLE = [["opus", "sonnet"], ["sonnet", "opus"], ["haiku", "opus"], ["unknown", "opus"]];
  assert.deepStrictEqual(TABLE.map(([family]) => [family, lib().reviewerModelFor(family)]), TABLE);
});
caseEnd();
