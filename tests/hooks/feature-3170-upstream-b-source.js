#!/usr/bin/env node
"use strict";
// Tests: hooks/lib/upstream-b-source.js, hooks/lib/askuser-dialog-levels.js, hooks/pre-tool-use-askuser-jev.js
// Tags: TL2, upstream-inconsistency, upstream-b, dialog-source, payload-grammar, askuserquestion, table-driven, parser, scope:issue-specific, pwsh-not-required
// #3170 S4-2: the metadata.source payload grammar v1 of the upstream-inconsistency dialog
// (<dialog id>~v1;f=<format>;c=<cycle>;e=<reentry>;r=<round>;q=<kind>:<id>><step>[,...]) round-trips
// through encode/decode, and every value outside the grammar decodes to null (never read in part).
// normalizeDialogId drops the payload only for that dialog ID, so classify reads it high and the
// route log keeps the bare ID; a foreign ID carrying `~` stays malformed.
// TL3 gap: whether claude -p delivers a metadata.source this long byte-for-byte (S4-0 probe, main conversation).

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f3170s-"));
const savedAgentsState = process.env.AGENTS_STATE_DIR;
process.env.AGENTS_STATE_DIR = path.join(SCRATCH, "agents-state");
fs.mkdirSync(path.join(SCRATCH, "transcripts"));
after(() => {
  if (savedAgentsState === undefined) delete process.env.AGENTS_STATE_DIR;
  else process.env.AGENTS_STATE_DIR = savedAgentsState;
  fs.rmSync(SCRATCH, { recursive: true, force: true });
  restore();
});

const F = require("./feature-2852-reset-allowance/fixture");
const SRC_MOD = "hooks/lib/upstream-b-source.js";
const src = (name) => F.need(SRC_MOD, name);
const levels = F.mod("hooks/lib/askuser-dialog-levels.js");
const DIALOG = "codex-review-loop.upstream-inconsistency";
const ID40 = "a".repeat(40);
const ID41 = "a".repeat(41);
const VALID_BODY = "v1;f=detail-plan;c=1;e=0;r=2;q=reviewer:C1>outline,reviewer:C2>clarify_intent";
const VALID = `${DIALOG}~${VALID_BODY}`;
// pick(o) — the decoded fields this test pins (an implementation may carry more).
const pick = (o) => o && { format: o.format, cycle: o.cycle, reentry: o.reentry, round: o.round,
  items: Array.isArray(o.items) ? o.items.map((i) => ({ kind: i.kind, id: i.id, step: i.step })) : o.items };

caseBegin("encode-decode-round-trip", "hooks/lib/upstream-b-source.js");
test("encode prints the fixed-order v1 string and decode reads it back, for every format, kind and return step", () => {
  const encode = src("encode");
  const decode = src("decode");
  const ROWS = [
    [{ format: "detail-plan", cycle: 1, reentry: 0, round: 2, items: [{ kind: "reviewer", id: "C1", step: "outline" }, { kind: "reviewer", id: "C2", step: "clarify_intent" }] }, VALID],
    [{ format: "outline-plan", cycle: 3, reentry: 1, round: 1, items: [{ kind: "planner-objection", id: "O-1", step: "clarify_intent" }] },
      `${DIALOG}~v1;f=outline-plan;c=3;e=1;r=1;q=planner-objection:O-1>clarify_intent`],
    [{ format: "security-plan", cycle: 2, reentry: 0, round: 10, items: [{ kind: "reviewer", id: ID40, step: "outline" }] },
      `${DIALOG}~v1;f=security-plan;c=2;e=0;r=10;q=reviewer:${ID40}>outline`],
    [{ format: "test-review", cycle: 1, reentry: 2, round: 3, items: [
      { kind: "reviewer", id: "C1", step: "clarify_intent" }, { kind: "reviewer", id: "C_2", step: "outline" },
      { kind: "planner-objection", id: "C3", step: "detail" }, { kind: "reviewer", id: "C4", step: "write_tests" }] },
    `${DIALOG}~v1;f=test-review;c=1;e=2;r=3;q=reviewer:C1>clarify_intent,reviewer:C_2>outline,planner-objection:C3>detail,reviewer:C4>write_tests`],
  ];
  for (const [obj, want] of ROWS) {
    assert.strictEqual(encode(obj), want, `encode ${obj.format}`);
    assert.deepStrictEqual(pick(decode(want)), obj, `decode ${obj.format}`);
    assert.deepStrictEqual(pick(decode(encode(obj))), obj, `round trip ${obj.format}`);
  }
  const m = F.need(SRC_MOD);
  assert.strictEqual(m.DIALOG_ID, DIALOG, "DIALOG_ID names the upstream-inconsistency dialog");
  assert.deepStrictEqual(m.FORMATS.slice().sort(), ["detail-plan", "outline-plan", "security-plan", "test-review"]);
});
caseEnd();

caseBegin("decode-rejects-grammar-violations", "hooks/lib/upstream-b-source.js");
test("every value outside the v1 grammar decodes to null (table-driven)", () => {
  const decode = src("decode");
  assert.ok(decode(VALID) !== null, "control: the valid value decodes");
  const body = (o) => {
    const f = Object.assign({ v: "v1", f: "detail-plan", c: "1", e: "0", r: "2", q: "reviewer:C1>outline" }, o);
    return `${DIALOG}~${f.v};f=${f.f};c=${f.c};e=${f.e};r=${f.r};q=${f.q}`;
  };
  const items = (n) => Array.from({ length: n }, (_x, i) => `reviewer:C${i + 1}>outline`).join(",");
  assert.ok(decode(body({ q: items(4) })) !== null, "control: 4 items decode");
  assert.ok(decode(body({ q: `reviewer:${ID40}>outline` })) !== null, "control: a 40-character id decodes");
  const ROWS = [
    ["format outside FORMATS", body({ f: "plan-review" })],
    ["format empty", body({ f: "" })],
    ["cycle not an integer (1.5)", body({ c: "1.5" })],
    ["cycle not a number", body({ c: "x" })],
    ["cycle empty", body({ c: "" })],
    ["reentry not an integer", body({ e: "0.5" })],
    ["round not an integer", body({ r: "two" })],
    ["round in hex", body({ r: "0x2" })],
    ["kind outside reviewer/planner-objection", body({ q: "planner:C1>outline" })],
    ["kind in another case", body({ q: "Reviewer:C1>outline" })],
    ["id empty", body({ q: "reviewer:>outline" })],
    ["id with a space", body({ q: "reviewer:C 1>outline" })],
    ["id with a dot", body({ q: "reviewer:C.1>outline" })],
    ["id of 41 characters", body({ q: `reviewer:${ID41}>outline` })],
    ["step outside b_return_step (research)", body({ q: "reviewer:C1>research" })],
    ["step outside b_return_step (write_code)", body({ q: "reviewer:C1>write_code" })],
    ["step empty", body({ q: "reviewer:C1>" })],
    ["q with 0 items", body({ q: "" })],
    ["q with 5 items", body({ q: items(5) })],
    ["q with a trailing comma", body({ q: "reviewer:C1>outline," })],
    ["an extra field", `${body({})};x=1`],
    ["a missing field (no e=)", `${DIALOG}~v1;f=detail-plan;c=1;r=2;q=reviewer:C1>outline`],
    ["fields out of order", `${DIALOG}~v1;c=1;f=detail-plan;e=0;r=2;q=reviewer:C1>outline`],
    ["version v2", body({ v: "v2" })],
    ["no version", `${DIALOG}~f=detail-plan;c=1;e=0;r=2;q=reviewer:C1>outline`],
    ["no ~ (bare dialog id)", DIALOG],
    ["no ~ (payload glued on)", `${DIALOG}${VALID_BODY}`],
    ["another dialog id", `issue-create.confirm-gate~${VALID_BODY}`],
    ["empty string", ""],
  ];
  for (const [label, value] of ROWS) assert.strictEqual(decode(value), null, `${label}: ${value}`);
  for (const v of [null, undefined, 42, {}, ["x"]]) assert.strictEqual(decode(v), null, `non-string ${JSON.stringify(v)}`);
});
test("encode refuses an object outside the grammar (null, never a partial string)", () => {
  const encode = src("encode");
  const base = { format: "detail-plan", cycle: 1, reentry: 0, round: 2, items: [{ kind: "reviewer", id: "C1", step: "outline" }] };
  const ROWS = [
    ["format", { format: "plan-review" }],
    ["cycle", { cycle: 1.5 }],
    ["kind", { items: [{ kind: "planner", id: "C1", step: "outline" }] }],
    ["id 41", { items: [{ kind: "reviewer", id: ID41, step: "outline" }] }],
    ["step", { items: [{ kind: "reviewer", id: "C1", step: "research" }] }],
    ["0 items", { items: [] }],
    ["5 items", { items: Array.from({ length: 5 }, (_x, i) => ({ kind: "reviewer", id: `C${i}`, step: "outline" })) }],
  ];
  for (const [label, over] of ROWS) assert.strictEqual(encode(Object.assign({}, base, over)), null, label);
});
caseEnd();

caseBegin("normalize-drops-payload-only-for-the-payload-dialog", "hooks/lib/askuser-dialog-levels.js");
test("normalizeDialogId: the upstream-inconsistency payload is dropped and classifies high; a foreign ~ stays malformed", () => {
  const ROWS = [
    ["payload of v1", VALID, DIALOG],
    ["any text after ~", `${DIALOG}~not-v1-at-all`, DIALOG],
    ["bare id (regression)", DIALOG, DIALOG],
    ["numbered suffix (regression)", `${DIALOG}_2`, DIALOG],
  ];
  for (const [label, raw, want] of ROWS) assert.strictEqual(levels.normalizeDialogId(raw), want, label);
  assert.deepStrictEqual(levels.classify(levels.normalizeDialogId(VALID)), { level: "high" }, "classify reads high");
  const foreign = `issue-create.confirm-gate~${VALID_BODY}`;
  const n = levels.normalizeDialogId(foreign);
  assert.strictEqual(n, foreign, "a foreign id keeps its ~ part");
  assert.strictEqual(levels.DIALOG_ID_RE.test(n), false, "so it fails DIALOG_ID_RE (route malformed-id)");
  assert.strictEqual(levels.classify(n), null);
});
caseEnd();

caseBegin("route-log-keeps-the-bare-id", "hooks/pre-tool-use-askuser-jev.js");
test("the route record of a payload-carrying dialog holds the bare ID and no payload text", () => {
  const routeLog = F.mod("hooks/lib/askuser-route-log.js").routeLogPath();
  const run = (source, id) => {
    const env = Object.assign({}, process.env, { JEV: "off", CLAUDE_TRANSCRIPT_BASE_DIR: path.join(SCRATCH, "transcripts") });
    delete env.CLAUDE_CODE_SESSION_ID;
    const input = {
      hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", session_id: "f3170s-route", tool_use_id: id, cwd: SCRATCH,
      tool_input: { questions: [{ question: "C1: which way?", header: "C1", multiSelect: false,
        options: [{ label: "A: revise", description: "a" }, { label: "B: return", description: "b" }] }], metadata: { source } },
    };
    const r = spawnSync(process.execPath, [path.join(F.ROOT, "hooks", "pre-tool-use-askuser-jev.js")],
      { input: JSON.stringify(input), env, cwd: SCRATCH, encoding: "utf8", timeout: 30000 });
    assert.strictEqual(r.status, 0, `hook exit 0: ${r.stderr}`);
    const lines = fs.readFileSync(routeLog, "utf8").trim().split(/\r?\n/);
    return { line: lines[lines.length - 1], rec: JSON.parse(lines[lines.length - 1]) };
  };
  const own = run(VALID, "toolu_route_own");
  assert.strictEqual(own.rec.dialog_id, DIALOG, own.line);
  for (const frag of ["~", "v1;", "f=detail-plan", "q=reviewer"]) assert.ok(!own.line.includes(frag), `no payload text ${frag}: ${own.line}`);
  const foreign = run(`issue-create.confirm-gate~${VALID_BODY}`, "toolu_route_foreign");
  assert.strictEqual(foreign.rec.dialog_id, "(malformed)", foreign.line);
});
caseEnd();
