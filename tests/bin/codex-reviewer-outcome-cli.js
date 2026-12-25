"use strict";
// Tests: bin/lib/codex-reviewer/outcome-cli.js
// Tags: TL2, scope:issue-specific, issue-2929, codex, review, mcp, cli
// #2929 Step 23: the command line codex-reviewer.sh reads. classify prints status=, kind=, reason=, unread= and
// unsafe=, one line each, from the files of the work dir; without-prompt prints the stderr without the echoed prompt.
// TL3 gap (what this test does NOT catch):
// - the stderr of a real codex run; the text here has the shape measured with codex-cli 0.179.0
// - codex-reviewer.sh parsing these lines (codex-reviewer-outcome*.sh cover it)
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2929-outcome-cli-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const CLI = path.join(__dirname, "..", "..", "bin", "lib", "codex-reviewer", "outcome-cli.js");
const PROMPT = "Review this plan.\n1. edit a.txt\n";
const HEAD = "OpenAI Codex v0.179.0\n--------\nmodel: stub\n--------\nuser\n";
const NOT_SERVED = "mcp: fs/read_file (failed)\n\nCaused by:\n    Mcp error: -32001: missing\n";
const DONE = "mcp: fs/read_file (completed)\n";
const stderrOf = (events) => `${HEAD}${PROMPT}codex\n${events}codex\nAPPROVED\n`;
const served = (p) => ({ kind: "served", path: p });
const missing = (p) => ({ kind: "unserved", path: p, scope: "target", reason: "missing" });

const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 30000 });

let n = 0;
// setup(files) — a work dir holding the given files (name -> text); returns name -> path.
function setup(files) {
  const dir = path.join(TMP, `w${++n}`);
  fs.mkdirSync(dir);
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return (name) => (name ? path.join(dir, name) : dir);
}
// classify(over) — the five printed lines as an object, plus their order.
function classify({ events = "", log = [], work = {}, reply = "APPROVED\n" }) {
  const at = setup({
    prompt: PROMPT, reply, stderr: stderrOf(events), log: log.map((l) => `${JSON.stringify(l)}\n`).join(""), ...work,
  });
  const r = cli("classify", at(), at("prompt"), at("reply"), at("stderr"), at("log"));
  assert.strictEqual(r.status, 0, r.stderr);
  const rows = r.stdout.trimEnd().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]);
  assert.deepStrictEqual(rows.map(([k]) => k), ["status", "kind", "reason", "unread", "unsafe"]);
  return Object.fromEntries(rows);
}

caseBegin("classify-prints-the-five-lines", "bin/lib/codex-reviewer/outcome-cli.js");
test("a clean review is valid with every other line empty", () => {
  assert.deepStrictEqual(classify({ events: DONE, log: [served("a.txt")] }), { status: "valid", kind: "", reason: "", unread: "", unsafe: "" });
});
test("an empty reply prints its kind and reason", () => {
  const got = classify({ reply: "\n" });
  assert.deepStrictEqual([got.status, got.kind, got.reason], ["invalid", "empty-output", "empty reviewer output"]);
});
caseEnd();

caseBegin("classify-reads-the-files-before-the-launch", "bin/lib/codex-reviewer/outcome-cli.js");
test("files.z and deleted.z tell a vanished file from one that was not there", () => {
  const rows = [
    ["listed", { "files.z": "b.txt\0gone.txt\0", "deleted.z": "" }, "vanished", "gone.txt (vanished)"],
    ["not listed", { "files.z": "b.txt\0", "deleted.z": "" }, "absent", ""],
    ["listed but already deleted", { "files.z": "b.txt\0gone.txt\0", "deleted.z": "gone.txt\0" }, "absent", ""],
    ["no files.z", { "deleted.z": "" }, "vanished", "gone.txt (vanished)"],
    ["no deleted.z", { "files.z": "b.txt\0" }, "vanished", "gone.txt (vanished)"],
  ];
  for (const [name, work, reason, unsafe] of rows) {
    const got = classify({ events: NOT_SERVED, log: [missing("gone.txt")], work });
    assert.deepStrictEqual(
      [got.status, got.unread, got.unsafe],
      ["valid", `## Codex Review Scope: UNREAD — 1: gone.txt (${reason})`, unsafe], name,
    );
  }
});
caseEnd();

caseBegin("classify-reads-must-read", "bin/lib/codex-reviewer/outcome-cli.js");
test("a full test review needs one of its must_read files served", () => {
  const work = { "must-read": "other=c.txt\nmust_read=a.txt\r\nmust_read=b.txt\n" };
  const none = classify({ events: DONE, log: [served("c.txt")], work });
  assert.deepStrictEqual([none.status, none.kind], ["invalid", "mcp-read-none"], "only a file no must_read line names");
  for (const rel of ["a.txt", "b.txt"]) assert.strictEqual(classify({ events: DONE, log: [served(rel)], work }).status, "valid", rel);
});
caseEnd();

caseBegin("classify-with-inputs-missing", "bin/lib/codex-reviewer/outcome-cli.js");
test("no read record is an unknown outcome; no reply file is a failure that prints nothing", () => {
  const at = setup({ prompt: PROMPT, reply: "APPROVED\n", stderr: stderrOf(DONE) });
  const noLog = cli("classify", at(), at("prompt"), at("reply"), at("stderr"), at("log"));
  assert.strictEqual(noLog.status, 0, noLog.stderr);
  assert.match(noLog.stdout, /^status=invalid\nkind=mcp-outcome-unknown\nreason=MCP-OUTCOME-UNKNOWN: \S/);
  const noReply = cli("classify", at(), at("prompt"), at("no-reply"), at("stderr"), at("log"));
  assert.notStrictEqual(noReply.status, 0);
  assert.strictEqual(noReply.stdout, "");
});
caseEnd();

caseBegin("without-prompt-drops-the-echo", "bin/lib/codex-reviewer/outcome-cli.js");
test("the stderr is printed without the prompt codex repeats in it", () => {
  const at = setup({ prompt: PROMPT, stderr: stderrOf(DONE) });
  const r = cli("without-prompt", at("prompt"), at("stderr"));
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, `${HEAD}codex\n${DONE}codex\nAPPROVED\n`);
});
caseEnd();
