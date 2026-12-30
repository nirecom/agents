"use strict";
// Tests: bin/lib/codex-launch/classify.js, bin/lib/codex-launch/echo.js
// Tags: TL1, scope:issue-specific, issue-3109, codex, review, classification
// #3109: which kind of failure a codex stderr shows. Texts that only passed through codex never count.
// TL3 gap (what this test does NOT catch):
// - a real usage-limit error of codex; it cannot be reproduced on demand, the texts were taken from session logs
const { caseBegin, caseEnd } = require("../lib/harness");

const assert = require("node:assert");
const path = require("node:path");
const { test } = require("node:test");

const LIB = path.join(__dirname, "..", "..", "bin", "lib", "codex-launch");
const classify = (stderr, prompt) => require(path.join(LIB, "classify.js")).classify(stderr, prompt);
const locateEcho = (lines, prompt) => require(path.join(LIB, "echo.js")).locateEcho(lines, prompt);

const PROMPT = "Review this plan.\n1. edit a.txt\n";
const HEAD = "OpenAI Codex v0.179.0\n--------\nmodel: stub\n--------\nuser\n";
const LIMIT = "You've hit your usage limit. Upgrade to Pro or try again at 3:31 PM.";
const run = (events, prompt = PROMPT) => `${HEAD}${prompt}${events}`;
const classOf = (stderr, prompt = PROMPT) => classify(stderr, prompt).class;

// [error text, class]
const KINDS = [
  [LIMIT, "usage-limit"],
  ["You\u2019ve hit your usage limit. Try again at Dec 10th, 2026 6:21 PM.", "usage-limit"],
  ["YOU'VE HIT YOUR USAGE LIMIT.", "usage-limit"],
  ["Your workspace is out of credits. Ask your workspace owner to refill in order to continue.", "usage-limit"],
  ["unexpected status 401 Unauthorized: Missing bearer", "auth-401"],
  ["Authentication required", "auth-401"],
  ["unexpected status 429", "rate-limit"],
  ["Rate limit reached for requests", "rate-limit"],
  ["Too Many Requests", "rate-limit"],
  ["The model gpt-x is not supported with this account", "model-error"],
  ["model gpt-x not found", "model-error"],
  ["The model `gpt-x` does not exist", "model-error"],
  ["connect ECONNREFUSED 127.0.0.1:443", "network"],
  ["getaddrinfo ENOTFOUND api.example.com", "network"],
  ["request failed: ETIMEDOUT", "network"],
  ["Selected model is at capacity. Please try a different model.", "unclassified"],
  ["request id 4290 stopped after 14012 ms", "unclassified"],
  ["file not found", "unclassified"],
];

caseBegin("every-class-with-and-without-header", "bin/lib/codex-launch/classify.js");
test("each error text gets its class, alone or as the ERROR line of a run", () => {
  for (const [text, want] of KINDS) {
    assert.strictEqual(classOf(`${text}\n`), want, `no header: ${text}`);
    assert.strictEqual(classOf(run(`codex\nReading.\nERROR: ${text}\n`)), want, `with header: ${text}`);
  }
});
caseEnd();

caseBegin("first-matching-class-wins", "bin/lib/codex-launch/classify.js");
test("a text that fits two classes takes the earlier one", () => {
  const both = [
    ["hit your usage limit (429 Too Many Requests)", "usage-limit"],
    ["401 Unauthorized: rate limit unknown", "auth-401"],
    ["429 for model gpt-x: not found", "rate-limit"],
    ["model not found, connect failed", "model-error"],
  ];
  for (const [text, want] of both) assert.strictEqual(classOf(`${text}\n`), want, text);
});
caseEnd();

caseBegin("error-line-forms", "bin/lib/codex-launch/classify.js");
test("the ERROR line is found behind a timestamp and colour codes, with CRLF line ends", () => {
  const forms = [
    `2026-12-10T06:21:00.123456Z ERROR codex_core: ${LIMIT}\n`,
    `\u001b[31mERROR\u001b[0m: ${LIMIT}\n`,
    `\u001b[2m2026-12-10T06:21:00Z\u001b[0m \u001b[31mERROR\u001b[0m codex: ${LIMIT}\n`,
  ];
  for (const form of forms) assert.strictEqual(classOf(run(form)), "usage-limit", JSON.stringify(form));
  assert.strictEqual(classOf(run(`ERROR: ${LIMIT}\n`).replace(/\n/g, "\r\n")), "usage-limit", "CRLF");
});
caseEnd();

caseBegin("only-the-last-error-line-counts", "bin/lib/codex-launch/classify.js");
test("an earlier ERROR line does not decide", () => {
  assert.strictEqual(classOf(run(`ERROR: ${LIMIT}\nERROR: 401 Unauthorized\n`)), "auth-401");
  assert.strictEqual(classOf(run(`ERROR: 401 Unauthorized\nERROR: ${LIMIT}\n`)), "usage-limit");
});
caseEnd();

caseBegin("limit-text-that-passed-through", "bin/lib/codex-launch/classify.js");
test("the limit text in the prompt or in what codex read is not a usage limit", () => {
  const prompt = `Review this diff.\n+ERROR: ${LIMIT}\n`;
  assert.strictEqual(classOf(run("ERROR: 401 Unauthorized\n", prompt), prompt), "auth-401", "prompt, other error");
  assert.strictEqual(classOf(run("codex\nReading.\n", prompt), prompt), "unclassified", "prompt, no error line");
  assert.strictEqual(classOf(run(`exec cat fixture\n${LIMIT}\ncodex\nDone.\n`)), "unclassified", "read, no error line");
  assert.strictEqual(classOf(run(`exec cat fixture\n${LIMIT}\nERROR: boom\n`)), "unclassified", "read, unknown error");
});
caseEnd();

caseBegin("error-line-of-the-prompt", "bin/lib/codex-launch/echo.js");
test("an ERROR line at the start of a prompt line is not an error of the run", () => {
  for (const prompt of [`ERROR: ${LIMIT}\nWhy did this fail?\n`, `Why did this fail?\nERROR: ${LIMIT}\n`]) {
    assert.strictEqual(classOf(run("codex\nReading.\n", prompt), prompt), "unclassified", prompt);
    assert.strictEqual(classOf(run("", prompt), prompt), "unclassified", `nothing follows: ${prompt}`);
  }
});
caseEnd();

caseBegin("echo-cannot-be-located", "bin/lib/codex-launch/classify.js");
test("a header without a user section is unclassified, whatever follows", () => {
  assert.strictEqual(classOf(`OpenAI Codex v0.179.0\n--------\nmodel: stub\nERROR: ${LIMIT}\n`), "unclassified");
  assert.strictEqual(classOf(`OpenAI Codex v0.179.0\n--------\nmodel: stub\n--------\nERROR: ${LIMIT}\n`), "unclassified");
});
caseEnd();

caseBegin("empty-stderr", "bin/lib/codex-launch/classify.js");
test("no stderr is unclassified", () => assert.strictEqual(classOf(""), "unclassified"));
caseEnd();

caseBegin("classified-text-holds-the-time", "bin/lib/codex-launch/classify.js");
test("the returned text is the ERROR line, so the time is read from the error alone", () => {
  const { text } = classify(run(`codex\ntry again at 9:09 AM\nERROR: ${LIMIT}\n`), PROMPT);
  assert.match(text, /try again at 3:31 PM/);
  assert.doesNotMatch(text, /9:09/);
});
caseEnd();

caseBegin("echo-range", "bin/lib/codex-launch/echo.js");
test("locateEcho gives the line range of the prompt", () => {
  const { start, end } = locateEcho(run("codex\n").split("\n"), PROMPT);
  assert.deepStrictEqual([start, end], [5, 7]);
});
caseEnd();

caseBegin("echo-problem", "bin/lib/codex-launch/echo.js");
test("locateEcho reports a stderr it cannot read", () => {
  assert.ok(locateEcho(["ERROR: boom"], PROMPT).problem);
  assert.ok(locateEcho(["OpenAI Codex v0.179.0", "--------", "--------"], PROMPT).problem);
});
caseEnd();
