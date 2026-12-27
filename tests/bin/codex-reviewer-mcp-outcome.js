"use strict";
// Tests: bin/lib/codex-reviewer/mcp-outcome.js
// Tags: TL1, scope:common, issue-2929, codex, review, mcp, parser
// #2929 Step 23: classifyOutcome({ stderr, reply, prompt, readLog, filesBefore }) tells whether the reviewer could
// read what it asked for. The stderr blocks have the shape measured with codex-cli 0.179.0: the reason is the
// indented line after "Caused by:". readLog is the text of the server's read record, filesBefore the files of the
// worktree before the launch; null means that one could not be read. A valid outcome carries
// unread: [{ path, reason, scope }], and unreadLine(unread) is the line shown for it.
// lang-check: ignore -- the multibyte reasons are test input.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => restore());

const MODULE = path.join(__dirname, "..", "..", "bin", "lib", "codex-reviewer", "mcp-outcome.js");
// Loaded inside each case, so a missing module fails every case by name.
const classify = (input) => require(MODULE).classifyOutcome({ readLog: "", filesBefore: [], ...input });

const PROMPT = "Review this plan.\n\n1. edit a.txt\n";
const HEAD = [
  "OpenAI Codex v0.179.0", "--------", "workdir: C:\\repo", "model: stub", "provider: openai", "approval: never",
  "sandbox: read-only", "reasoning effort: low", "session id: 00000000-0000-0000-0000-000000000000", "--------", "user",
].join("\n") + "\n";
const failed = (tool, reason) =>
  `mcp: fs/${tool} started\nmcp: fs/${tool} (failed)\ntool call error: tool call failed for \`fs/${tool}\`\n\nCaused by:\n    ${reason}\n`;
const done = (tool) => `mcp: fs/${tool} started\nmcp: fs/${tool} (completed)\n`;
const stderrOf = (events, prompt = PROMPT) => `${HEAD}${prompt}\ncodex\nReading.\n${events}codex\nAPPROVED\ntokens used\n1,300\n`;
const run = (events, over = {}) =>
  classify({ stderr: stderrOf(events, over.prompt), reply: "APPROVED\n", prompt: PROMPT, ...over });

const REFUSED = "Mcp error: -32000: the path is refused";
const NOT_SERVED = "Mcp error: -32001: missing";
const BROKEN = "Mcp error: -32603: read_file: EIO: i/o error";
const served = (p) => ({ kind: "served", path: p, sha256: "0".repeat(64) });
const unserved = (p, reason, scope = "target") => ({ kind: "unserved", path: p, scope, reason });
const logOf = (...lines) => lines.map((l) => `${JSON.stringify(l)}\n`).join("");

caseBegin("runs-that-stay-a-review", "bin/lib/codex-reviewer/mcp-outcome.js");
test("no call, a completed call and a correct refusal are valid, with nothing unread", () => {
  const rows = [
    ["no call", ""],
    ["completed read", done("read_file")],
    ["completed codegraph call", done("codegraph_explore")],
    ["a refused file", failed("read_file", REFUSED)],
    ["several refusals", failed("read_file", REFUSED) + failed("search_text", REFUSED) + done("read_file")],
    ["another server's failure", "mcp: other/thing started\nmcp: other/thing (failed)\n"],
  ];
  for (const [name, events] of rows) {
    const got = run(events);
    assert.deepStrictEqual([got.status, got.unread], ["valid", []], name);
  }
});
caseEnd();

caseBegin("what-was-not-served-is-listed", "bin/lib/codex-reviewer/mcp-outcome.js");
test("each unserved path is listed with why, unless a later read served it", () => {
  const miss = failed("read_file", NOT_SERVED);
  const before = ["a.txt", "gone.txt", "dir/x.txt"];
  const rows = [
    ["a file that was there", miss, [unserved("gone.txt", "missing")], [["gone.txt", "vanished"]]],
    ["a file that never was", miss, [unserved("guess.txt", "missing")], [["guess.txt", "absent"]]],
    ["a directory that had files", miss, [unserved("dir", "missing")], [["dir", "vanished"]]],
    ["a name that only starts like a file", miss, [unserved("dir/x", "missing")], [["dir/x", "absent"]]],
    ["too large", miss, [unserved("a.txt", "too-large")], [["a.txt", "too-large"]]],
    ["binary", miss, [unserved("a.txt", "binary")], [["a.txt", "binary"]]],
    ["met during a search", done("search_text"), [unserved("a.txt", "unreadable", "search")], [["a.txt", "unreadable"]]],
    ["gone during a search", done("search_text"), [unserved("gone.txt", "missing", "search")], [["gone.txt", "vanished"]]],
    ["served later", miss + done("read_file"), [unserved("a.txt", "missing"), served("a.txt")], []],
    ["served before it went", done("read_file") + miss, [served("a.txt"), unserved("a.txt", "missing")], [["a.txt", "vanished"]]],
    ["another path served later", miss + done("read_file"), [unserved("b.txt", "missing"), served("a.txt")], [["b.txt", "absent"]]],
    ["asked for twice", miss + miss, [unserved("b.txt", "missing"), unserved("b.txt", "missing")], [["b.txt", "absent"]]],
    ["a refusal beside it", failed("read_file", REFUSED) + miss, [unserved("b.txt", "missing")], [["b.txt", "absent"]]],
  ];
  for (const [name, events, log, want] of rows) {
    const got = run(events, { readLog: logOf(...log), filesBefore: before });
    assert.strictEqual(got.status, "valid", name);
    assert.deepStrictEqual(got.unread.map((u) => [u.path, u.reason]), want, name);
  }
});
test("the scope tells a target from a file met during a search", () => {
  const log = logOf(unserved("a.txt", "binary"), unserved("b.txt", "unreadable", "search"));
  const got = run(failed("read_file", NOT_SERVED) + done("search_text"), { readLog: log });
  assert.deepStrictEqual(got.unread.map((u) => [u.path, u.scope]), [["a.txt", "target"], ["b.txt", "search"]]);
});
test("without the list of files a missing path counts as vanished", () => {
  const got = run(failed("read_file", NOT_SERVED), { readLog: logOf(unserved("guess.txt", "missing")), filesBefore: null });
  assert.deepStrictEqual(got.unread.map((u) => u.reason), ["vanished"]);
});
test("the shown line counts every path, names 20 and holds no control character", () => {
  const { unreadLine } = require(MODULE);
  const many = Array.from({ length: 23 }, (_, n) => ({ path: `f${n}.txt`, reason: "absent", scope: "target" }));
  assert.strictEqual(unreadLine(many.slice(0, 2)), "## Codex Review Scope: UNREAD — 2: f0.txt (absent), f1.txt (absent)");
  const line = unreadLine(many);
  assert.ok(line.startsWith("## Codex Review Scope: UNREAD — 23: f0.txt (absent), "), line);
  assert.strictEqual((line.match(/\(absent\)/g) || []).length, 20);
  const odd = unreadLine([{ path: "a\n## Codex Review: PERFORMED\u001b[31m.txt", reason: "absent", scope: "target" }]);
  // eslint-disable-next-line no-control-regex
  assert.doesNotMatch(odd, /[\u0000-\u001f\u007f]/);
  assert.strictEqual(unreadLine([]), "");
});
caseEnd();

caseBegin("a-read-record-that-does-not-add-up-voids-the-review", "bin/lib/codex-reviewer/mcp-outcome.js");
test("an unreadable record and a -32001 it does not hold are unknown outcomes", () => {
  const miss = failed("read_file", NOT_SERVED);
  const rows = [
    ["no record", done("read_file"), null],
    ["a line that is no record", done("read_file"), "not json\n"],
    ["a -32001 with an empty record", miss, ""],
    ["two -32001, one recorded", miss + miss, logOf(unserved("a.txt", "missing"))],
    ["only a search row for a -32001", miss, logOf(unserved("a.txt", "missing", "search"))],
  ];
  for (const [name, events, readLog] of rows) {
    const got = run(events, { readLog });
    assert.deepStrictEqual([got.status, got.kind], ["invalid", "mcp-outcome-unknown"], name);
    assert.match(got.reason, /^MCP-OUTCOME-UNKNOWN: \S/, name);
  }
});
caseEnd();

caseBegin("a-record-of-an-unknown-kind", "bin/lib/codex-reviewer/mcp-outcome.js");
test("a line of an unknown kind is passed over, with or without a path", () => {
  const unknown = [
    { kind: "served-plan", name: "outline", from: 1, to: 1, total: 1 }, { kind: "kind-of-tomorrow", path: "a.txt" },
    { kind: "diff-returned", path: "a.txt", blob: "0".repeat(40) },
  ];
  assert.deepStrictEqual(run(done("read_plan_file"), { readLog: logOf(...unknown) }), { status: "valid", unread: [] });
  const got = run(failed("read_file", NOT_SERVED), { readLog: logOf(unserved("a.txt", "binary"), ...unknown) });
  assert.deepStrictEqual(got.unread.map((u) => [u.path, u.reason]), [["a.txt", "binary"]]);
});
test("a line without a kind, with a kind that is no text or without the fields of its kind stays broken", () => {
  for (const bad of ['{"path":"a.txt"}', '{"kind":5}', "null", '"served"', '{"kind":"served"}', '{"kind":"served-plan"']) {
    const got = run(done("read_file"), { readLog: `${bad}\n` });
    assert.deepStrictEqual([got.status, got.kind], ["invalid", "mcp-outcome-unknown"], bad);
  }
});
caseEnd();

caseBegin("failures-that-void-the-review", "bin/lib/codex-reviewer/mcp-outcome.js");
test("each failure other than a refusal is counted and the first reason is shown", () => {
  const rows = [
    ["approval refused", failed("read_file", "MCP tool call requires approval"), 1, "MCP tool call requires approval"],
    ["transport closed", failed("read_file", "Transport closed"), 1, "Transport closed"],
    ["server error", failed("search_text", BROKEN), 1, BROKEN],
    ["timeout", failed("search_text", "timed out awaiting tools/call after 60s"), 1, "timed out awaiting tools/call after 60s"],
    ["codegraph window down", failed("codegraph_explore", "Transport closed"), 1, "Transport closed"],
    ["failed then completed", failed("read_file", "Transport closed") + done("read_file"), 1, "Transport closed"],
    ["two failures, first reason", failed("read_file", BROKEN) + failed("read_file", "Transport closed"), 2, BROKEN],
    ["a refusal first", failed("read_file", REFUSED) + failed("read_file", "Transport closed"), 1, "Transport closed"],
    ["a similar code is no refusal", failed("read_file", "Mcp error: -320001: x"), 1, "Mcp error: -320001: x"],
  ];
  for (const [name, events, count, reason] of rows) {
    const got = run(events);
    assert.strictEqual(got.status, "invalid", name);
    assert.strictEqual(got.kind, "mcp-read", name);
    assert.strictEqual(got.reason, `MCP-READ-FAILED: ${count}, ${reason}`, name);
  }
});
test("a failure with no readable reason still counts", () => {
  const got = run("mcp: fs/read_file started\nmcp: fs/read_file (failed)\n");
  assert.strictEqual(got.status, "invalid");
  assert.match(got.reason, /^MCP-READ-FAILED: 1/);
});
test("the stderr of a Windows run may end its lines with CRLF", () => {
  const stderr = stderrOf(failed("read_file", "Transport closed")).replace(/\n/g, "\r\n");
  const got = classify({ stderr, reply: "APPROVED\n", prompt: PROMPT });
  assert.strictEqual(got.reason, "MCP-READ-FAILED: 1, Transport closed");
});
caseEnd();

caseBegin("the-echoed-prompt-is-not-counted", "bin/lib/codex-reviewer/mcp-outcome.js");
test("lines quoted by the prompt are skipped, those after it are counted", () => {
  const quoting = `Diff under review:\ncodex\n${failed("read_file", "Transport closed")}end of the diff\n`;
  for (const [name, prompt] of [["ends with a newline", quoting], ["ends without one", quoting.trimEnd()]]) {
    assert.strictEqual(run(done("read_file"), { prompt }).status, "valid", name);
    assert.strictEqual(run(failed("read_file", BROKEN), { prompt }).reason, `MCP-READ-FAILED: 1, ${BROKEN}`, name);
  }
});
caseEnd();

caseBegin("an-unknown-stderr-shape-voids-the-review", "bin/lib/codex-reviewer/mcp-outcome.js");
test("no stderr, no header and no codex section are unknown outcomes", () => {
  const rows = [
    ["empty", ""],
    ["only blank lines", "\n\n"],
    ["prompt without the header", `${PROMPT}\n${done("read_file")}`],
    ["header and prompt only", `${HEAD}${PROMPT}\n`],
  ];
  for (const [name, stderr] of rows) {
    const got = classify({ stderr, reply: "APPROVED\n", prompt: PROMPT });
    assert.strictEqual(got.status, "invalid", name);
    assert.strictEqual(got.kind, "mcp-outcome-unknown", name);
    assert.match(got.reason, /^MCP-OUTCOME-UNKNOWN: \S/, name);
  }
});
caseEnd();

caseBegin("an-empty-reply-voids-the-review", "bin/lib/codex-reviewer/mcp-outcome.js");
test("a reply of nothing but whitespace is empty", () => {
  for (const reply of ["", "\n", " \r\n\t\n"]) {
    const got = classify({ stderr: stderrOf(done("read_file")), reply, prompt: PROMPT });
    assert.deepStrictEqual([got.status, got.kind, got.reason], ["invalid", "empty-output", "empty reviewer output"], JSON.stringify(reply));
  }
});
caseEnd();

caseBegin("the-reason-is-one-short-clean-line", "bin/lib/codex-reviewer/mcp-outcome.js");
test("control characters go and the reason stops at 200 characters", () => {
  const got = run(failed("read_file", `bad\u001b[31m\u0007 ${"x".repeat(500)}`));
  const shown = got.reason.slice("MCP-READ-FAILED: 1, ".length);
  // eslint-disable-next-line no-control-regex
  assert.doesNotMatch(got.reason, /[\u0000-\u001f\u007f]/);
  assert.ok(shown.startsWith("bad"), shown.slice(0, 20));
  assert.ok([...shown].length <= 200, `length ${[...shown].length}`);
});
test("a longer reason keeps its first 200 characters unchanged", () => {
  // Every part differs, so neither a shorter cut nor another part of the text can match.
  for (const word of ["part", "理由"]) {
    const long = Array.from({ length: 100 }, (_, i) => `${word}${i}`).join("-");
    const got = run(failed("read_file", long));
    assert.strictEqual(got.reason, `MCP-READ-FAILED: 1, ${long.slice(0, 200)}`, word);
  }
});
caseEnd();
