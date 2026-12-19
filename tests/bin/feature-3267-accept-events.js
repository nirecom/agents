#!/usr/bin/env node
"use strict";
// Tests: bin/lib/concern-ledger/accept-events.js, bin/accept-exit6-residual
// Tags: TL2, step-reentry, review-residual-accept, exit6-marker, cli, table-driven, scope:issue-specific, pwsh-not-required
// #3267 S14: accept-events prints the latest user accept of a ledger format from every accept source
// (review_residual_accept, warnings_accepted_reason, accept_answer_used, exit6 marker); accept-exit6-residual
// writes the exit-6 marker bound to the current terminal and refuses every malformed input with exit 2.

// TL3 gap: the review wrappers calling accept-events inside a real loop are not exercised; both CLIs run
// directly on fixture state files and control dirs.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => restore());

const ROOT = path.resolve(__dirname, "..", "..");
const EVENTS_CLI = path.join(ROOT, "bin", "lib", "concern-ledger", "accept-events.js");
const EXIT6_CLI = path.join(ROOT, "bin", "accept-exit6-residual");
const STATE = () => process.env.WORKFLOW_STATE_DIR;
const AT = "2026-12-01T10:00:00.000Z";

const run = (cli, args) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", env: process.env });
let sidN = 0;
const newSid = () => `ae3267-${process.pid}-${++sidN}`;
const controlDir = (sid) => path.join(STATE(), `${sid}.control`);

function writeState(sid, evs) {
  fs.writeFileSync(path.join(STATE(), `${sid}.json`), JSON.stringify({ version: 5, steps: {}, events: evs }));
}
function writeControl(sid, name, body) {
  fs.mkdirSync(controlDir(sid), { recursive: true });
  fs.writeFileSync(path.join(controlDir(sid), name), body);
}
const events = (sid, format, extra) => run(EVENTS_CLI,
  ["--session", sid, "--control-dir", controlDir(sid), "--format", format, ...(extra || [])]);

// ---- accept-events ----------------------------------------------------------------------------
const SOURCES = [
  ["review_residual_accept", "detail-plan", { kind: "review_residual_accept", formats: ["detail-plan"], at: AT }],
  ["warnings_accepted_reason annotation", "test-review",
    { kind: "step_annotation", step: "review_tests", key: "warnings_accepted_reason", value: "ok", at: AT }],
  ["accept_answer_used review-tests-warnings", "test-review",
    { kind: "accept_answer_used", accept: "review-tests-warnings", at: AT }],
];
caseBegin("accept-events-each-event-source", "bin/lib/concern-ledger/accept-events.js");
for (const [label, format, ev] of SOURCES) {
  test(`accept-events: ${label} counts as an accept of ${format} only`, () => {
    const sid = newSid();
    writeState(sid, [ev]);
    const r = events(sid, format);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout, `${AT}\n`);
    const other = events(sid, format === "test-review" ? "detail-plan" : "test-review");
    assert.strictEqual(other.stdout, "", "an accept of one format never counts for another");
  });
}
caseEnd();

caseBegin("accept-events-non-accepts", "bin/lib/concern-ledger/accept-events.js");
test("accept-events: a null reason, other accepts and malformed events are not accepts", () => {
  const sid = newSid();
  writeState(sid, [
    { kind: "step_annotation", step: "review_tests", key: "warnings_accepted_reason", value: null, at: AT },
    { kind: "accept_answer_used", accept: "other", at: AT },
    { kind: "review_residual_accept", formats: "test-review", at: AT },
    { kind: "review_residual_accept", formats: ["test-review"] },
  ]);
  assert.strictEqual(events(sid, "test-review").stdout, "");
});
caseEnd();

caseBegin("accept-events-exit6-marker-latest", "bin/lib/concern-ledger/accept-events.js");
test("accept-events: the exit6 marker counts, the latest stamp wins, a malformed marker is ignored", () => {
  const sid = newSid();
  writeState(sid, [{ kind: "review_residual_accept", formats: ["test-review"], at: AT }]);
  writeControl(sid, "review-tests-exit6-accepted.txt", "accepted_at=2026-12-02T08:00:00.000Z\nreason=r\n");
  assert.strictEqual(events(sid, "test-review").stdout, "2026-12-02T08:00:00.000Z\n");
  writeControl(sid, "review-tests-exit6-accepted.txt", "reason=no stamp\n");
  assert.strictEqual(events(sid, "test-review").stdout, `${AT}\n`, "marker without accepted_at ignored");
  writeControl(sid, "review-tests-exit6-accepted.txt", "accepted_at=not-a-date\n");
  assert.strictEqual(events(sid, "test-review").stdout, `${AT}\n`, "unparsable stamp ignored");
});
caseEnd();

caseBegin("accept-events-after-filter", "bin/lib/concern-ledger/accept-events.js");
test("accept-events: --after keeps only a strictly later accept", () => {
  const sid = newSid();
  writeState(sid, [{ kind: "review_residual_accept", formats: ["outline-plan"], at: AT }]);
  assert.strictEqual(events(sid, "outline-plan", ["--after", "2026-12-01T09:59:59.000Z"]).stdout, `${AT}\n`);
  assert.strictEqual(events(sid, "outline-plan", ["--after", AT]).stdout, "", "equal is not later");
  assert.strictEqual(events(sid, "outline-plan", ["--after", "2026-12-02T00:00:00.000Z"]).stdout, "");
  assert.strictEqual(events(sid, "outline-plan", ["--after", "garbage"]).stdout, `${AT}\n`,
    "an unparsable --after filters nothing");
});
caseEnd();

caseBegin("accept-events-format-canonical", "bin/lib/concern-ledger/accept-events.js");
test("accept-events: security-code and review-security-shared are one canonical format", () => {
  const sid = newSid();
  writeState(sid, [{ kind: "review_residual_accept", formats: ["security-code"], at: AT }]);
  assert.strictEqual(events(sid, "review-security-shared").stdout, `${AT}\n`);
  const sid2 = newSid();
  writeControl(sid2, "security-code-exit6-accepted.txt", "accepted_at=2026-12-03T00:00:00.000Z\n");
  assert.strictEqual(events(sid2, "review-security-shared").stdout, "2026-12-03T00:00:00.000Z\n");
  assert.strictEqual(events(sid2, "security-code").stdout, "2026-12-03T00:00:00.000Z\n");
});
caseEnd();

caseBegin("accept-events-no-state", "bin/lib/concern-ledger/accept-events.js");
test("accept-events: no state and no control dir print nothing", () => {
  const r = events(newSid(), "test-review");
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, "");
});
caseEnd();

const EVENTS_USAGE = [
  ["missing --format", ["--session", "s1", "--control-dir", "x"]],
  ["unknown flag", ["--session", "s1", "--control-dir", "x", "--format", "test-review", "--bogus", "1"]],
  ["missing value", ["--session", "s1", "--control-dir", "x", "--format"]],
];
caseBegin("accept-events-usage-errors", "bin/lib/concern-ledger/accept-events.js");
for (const [label, args] of EVENTS_USAGE) {
  test(`accept-events: usage error (${label}) exits 2`, () => {
    const r = run(EVENTS_CLI, args);
    assert.strictEqual(r.status, 2);
    assert.match(r.stderr, /usage: accept-events/);
  });
}
caseEnd();

caseBegin("accept-events-invalid-sid", "bin/lib/concern-ledger/accept-events.js");
for (const bad of ["../escape", "a/b", "bad sid"]) {
  test(`accept-events: invalid session id ${JSON.stringify(bad)} exits 2`, () => {
    const r = run(EVENTS_CLI, ["--session", bad, "--control-dir", STATE(), "--format", "test-review"]);
    assert.strictEqual(r.status, 2);
    assert.match(r.stderr, /accept-events: invalid session id/);
  });
}
caseEnd();

// ---- accept-exit6-residual --------------------------------------------------------------------
const exit6 = (sid, format, reason) => run(EXIT6_CLI, ["--session", sid, "--format", format, "--reason", reason]);
const readMarker = (sid, name) => fs.readFileSync(path.join(controlDir(sid), name), "utf8");

caseBegin("exit6-accept-lifecycle", "bin/accept-exit6-residual");
test("accept-exit6-residual: accepted, already accepted, then a stale marker is replaced", () => {
  const sid = newSid();
  writeControl(sid, "test-review-terminal.txt", "6\nfp-one\nledger-one\n");
  const r1 = exit6(sid, "test-review", "residual is acceptable");
  assert.strictEqual(r1.status, 0, r1.stderr);
  assert.match(r1.stdout, /^accepted: test-review \(/);
  const body = readMarker(sid, "review-tests-exit6-accepted.txt");
  assert.match(body, /^accepted_at=\d{4}-\d\d-\d\dT/m);
  assert.match(body, /^reason=residual is acceptable$/m);
  assert.match(body, /^terminal_fp=fp-one$/m);
  assert.match(body, /^terminal_ledger=ledger-one$/m);
  const r2 = exit6(sid, "test-review", "again");
  assert.strictEqual(r2.status, 0, r2.stderr);
  assert.match(r2.stdout, /^already accepted: test-review/);
  assert.strictEqual(readMarker(sid, "review-tests-exit6-accepted.txt"), body, "already leaves the marker untouched");
  writeControl(sid, "test-review-terminal.txt", "6\nfp-two\nledger-two\n");
  const r3 = exit6(sid, "test-review", "new terminal");
  assert.strictEqual(r3.status, 0, r3.stderr);
  assert.match(r3.stdout, /^replaced stale accept marker: test-review/);
  const body3 = readMarker(sid, "review-tests-exit6-accepted.txt");
  assert.match(body3, /^terminal_fp=fp-two$/m);
  assert.match(body3, /^terminal_ledger=ledger-two$/m);
  assert.match(body3, /^reason=new terminal$/m);
  assert.deepStrictEqual(fs.readdirSync(controlDir(sid)).filter((n) => n.endsWith(".tmp")), [], "no tmp file left");
});
caseEnd();

caseBegin("exit6-accept-visible-to-accept-events", "bin/accept-exit6-residual");
test("accept-exit6-residual: the marker it writes is an accept that accept-events reports", () => {
  const sid = newSid();
  writeControl(sid, "security-code-terminal.txt", "6\nfp\nledger\n");
  assert.strictEqual(exit6(sid, "security-code", "ok").status, 0);
  assert.ok(fs.existsSync(path.join(controlDir(sid), "security-code-exit6-accepted.txt")));
  assert.match(events(sid, "review-security-shared").stdout, /^\d{4}-\d\d-\d\dT[\d:.]+Z\n$/);
});
caseEnd();

caseBegin("exit6-reason-300-boundary", "bin/accept-exit6-residual");
test("accept-exit6-residual: a 300-char reason is accepted (boundary)", () => {
  const sid = newSid();
  writeControl(sid, "test-review-terminal.txt", "6\nfp\nledger\n");
  const r = exit6(sid, "test-review", "y".repeat(300));
  assert.strictEqual(r.status, 0, r.stderr);
});
caseEnd();

const EXIT6_REFUSALS = [
  ["unknown format", (sid) => ["--session", sid, "--format", "code-review", "--reason", "r"], /unknown --format/],
  ["empty reason", (sid) => ["--session", sid, "--format", "test-review", "--reason", "   "], /--reason must be/],
  ["multi-line reason", (sid) => ["--session", sid, "--format", "test-review", "--reason", "a\nb"], /--reason must be/],
  ["reason over 300 chars", (sid) => ["--session", sid, "--format", "test-review", "--reason", "x".repeat(301)], /--reason must be/],
  ["traversal sid", () => ["--session", "../escape", "--format", "test-review", "--reason", "r"], /accept-exit6-residual:/],
  ["unknown argument", (sid) => ["--session", sid, "--bogus", "1"], /unknown argument: --bogus/],
  ["missing value", (sid) => ["--session", sid, "--format"], /--format needs a value/],
  ["missing --reason", (sid) => ["--session", sid, "--format", "test-review"], /usage: accept-exit6-residual/],
];
caseBegin("exit6-refuse-bad-input", "bin/accept-exit6-residual");
for (const [label, argsOf, re] of EXIT6_REFUSALS) {
  test(`accept-exit6-residual: ${label} exits 2 and writes no marker`, () => {
    const sid = newSid();
    writeControl(sid, "test-review-terminal.txt", "6\nfp\nledger\n");
    const r = run(EXIT6_CLI, argsOf(sid));
    assert.strictEqual(r.status, 2, r.stderr);
    assert.match(r.stderr, re);
    assert.ok(!fs.existsSync(path.join(controlDir(sid), "review-tests-exit6-accepted.txt")));
  });
}
caseEnd();

caseBegin("exit6-refuse-no-exit6-terminal", "bin/accept-exit6-residual");
for (const [label, terminal, re] of [
  ["no terminal", null, /no exit-6 terminal/],
  ["terminal rc 0", "0\nfp\nledger\n", /ended with exit 0, not 6/],
  ["terminal rc 1", "1\nfp\nledger\n", /ended with exit 1, not 6/],
]) {
  test(`accept-exit6-residual: ${label} exits 2 and writes no marker`, () => {
    const sid = newSid();
    if (terminal !== null) writeControl(sid, "detail-plan-terminal.txt", terminal);
    const r = exit6(sid, "detail-plan", "r");
    assert.strictEqual(r.status, 2, r.stderr);
    assert.match(r.stderr, re);
    assert.ok(!fs.existsSync(path.join(controlDir(sid), "detail-plan-exit6-accepted.txt")));
  });
}
caseEnd();
