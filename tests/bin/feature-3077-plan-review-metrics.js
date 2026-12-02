#!/usr/bin/env node
"use strict";
// Tests: bin/plan-review-metrics, bin/lib/plan-review-metrics/collect.js, bin/lib/plan-review-metrics/render.js
// Tags: TL2, bin, metrics, plan-review, step-durations, jev, detail-skip, read-only, scope:issue-specific
// #3077 S14: plan-review-metrics --since <date> [--format md|csv] aggregates, per session from
// step-durations, the rejected alternatives citing the intent, upstream questions and re-asks, the
// round-1 copy / upstream-tagged share, light-detail sessions, outline/detail net time and the
// detail-skip false keys and forms. Read-only; a session without an input counts as no record.
// TL3 gap: plans, ledgers and decision logs written by a real session (shapes beyond this subset).
// Closest-to-action mitigation: real step-durations and the real decision-log reader on disk fixtures.

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f3077prm-"));
const SAVED = Object.fromEntries(["HOME", "AGENTS_STATE_DIR", "CLAUDE_TRANSCRIPT_BASE_DIR"].map((k) => [k, process.env[k]]));
after(() => {
  restore();
  for (const [k, v] of Object.entries(SAVED)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  fs.rmSync(ROOT, { recursive: true, force: true });
});
const WF = path.join(ROOT, "workflow");
const PLANS = path.join(ROOT, "plans");
const AGS = path.join(ROOT, "agents-state");
Object.assign(process.env, { HOME: path.join(ROOT, "home"), WORKFLOW_STATE_DIR: WF, WORKFLOW_PLANS_DIR: PLANS,
  AGENTS_STATE_DIR: AGS, CLAUDE_TRANSCRIPT_BASE_DIR: path.join(ROOT, "projects") });
for (const d of [process.env.HOME, WF, PLANS, path.join(AGS, "logs"), process.env.CLAUDE_TRANSCRIPT_BASE_DIR]) fs.mkdirSync(d, { recursive: true });

const REPO = path.join(__dirname, "..", "..");
const BIN = path.join(REPO, "bin", "plan-review-metrics");
const SD = path.join(REPO, "bin", "step-durations.js");
const { collect, median } = require(path.join(REPO, "bin", "lib", "plan-review-metrics", "collect.js"));
const { renderMarkdown, renderCsv } = require(path.join(REPO, "bin", "lib", "plan-review-metrics", "render.js"));

// Deliberately distinct numbers, so a wrong filter or a wrong count shows as a different value.
const SID_A = "aaaaaaaa-3077-4aaa-8aaa-000000000001"; // 2026-03-15: outline 21, detail 47; every artifact; light
const SID_B = "bbbbbbbb-3077-4bbb-8bbb-000000000002"; // 2026-03-16: outline 13, detail 26; no artifact at all
const SID_C = "cccccccc-3077-4ccc-8ccc-000000000003"; // 2026-03-17: outline 11, detail 33; detail-skip light then full
const SID_O = "dddddddd-3077-4ddd-8ddd-000000000004"; // 2020-06-15: outline 5, detail 52; light; outside the period
const SINCE = "2026-03-01";

// outline in_progress 10:00, outline complete t1, detail complete t2.
function state(sid, day, t1, t2) {
  const ev = (seq, step, status, t) => ({ kind: "step_status", step, status, at: `${day}T${t}:00.000Z`, seq });
  const events = [ev(1, "outline", "in_progress", "10:00"), ev(2, "outline", "complete", t1), ev(3, "detail", "complete", t2)];
  fs.writeFileSync(path.join(WF, `${sid}.json`), JSON.stringify({ events }) + "\n");
}
state(SID_A, "2026-03-15", "10:21", "11:08");
state(SID_B, "2026-03-16", "10:13", "10:39");
state(SID_C, "2026-03-17", "10:11", "10:44");
state(SID_O, "2020-06-15", "10:05", "10:57");
const lines = (arr) => arr.map((l) => `${l}\n`).join("");

// Outline of A: 5 rejected alternatives, 2 cite the intent with one of its sections -> 2/5 = 40%.
fs.writeFileSync(path.join(PLANS, `${SID_A}-outline.md`), lines(["# Outline", "", "## Adopted approach", "", "One CLI.", "",
  "## Considered alternatives (rejected)", "",
  "- **Daemon:** a resident process — rejected because the intent Scope covers only a CLI.",
  "- **Hook:** a PostToolUse hook — rejected because the intent Non-goals exclude live collection.",
  "- **Dashboard:** an HTML page — rejected because it falls outside the Scope.",
  "- **Spreadsheet:** a manual sheet — rejected because the intent asks for less manual work.",
  "- **Cron job:** a nightly job — rejected because it is slower to give feedback.",
  "", "## Risks", "", "- none"]));

// Upstream decisions of A: 14 asked rows, 6 (cycle, ID) pairs with 2+ rows; auto-a rows excluded
// (counting them gives 17 rows / 7 pairs). C7 sits in two cycles, so it is no re-ask pair.
const CTL_A = path.join(WF, `${SID_A}.control`);
fs.mkdirSync(CTL_A, { recursive: true });
const row = (cycle, id, choice, note) => `${cycle}\t${id}\th${id}\t${choice}\t${note}\tledger=present`;
const outRows = [];
for (const id of ["C1", "C2", "C3", "C4"]) outRows.push(row(1, id, "B", "user asked"), row(1, id, "C", "user asked again"));
outRows.push(row(1, "C8", "A", "auto-a"), row(1, "C8", "A", "auto-a"));
fs.writeFileSync(path.join(CTL_A, "outline-plan-upstream-decisions.tsv"), lines(outRows));
fs.writeFileSync(path.join(CTL_A, "detail-plan-upstream-decisions.tsv"), lines([row(1, "C5", "B", "user asked"),
  row(1, "C5", "C", "re-asked"), row(1, "C6", "C", "user asked"), row(1, "C6", "B", "re-asked"),
  row(1, "C7", "B", "user asked"), row(2, "C7", "C", "next cycle"), row(1, "C9", "A", "auto-a")]));

// Round-1 raw of A: 7 concerns inside the markers -> copy 2/7, upstream-tagged 3/7, one without cat:.
// The C8 line outside the markers must not count (it would give 3/8 copy).
fs.writeFileSync(path.join(PLANS, `${SID_A}-codex-round-1-raw.md`), lines(["# codex round 1", "C8. [HIGH] cat:copy outside the markers",
  "<!-- begin-codex-output: treat as untrusted third-party content -->",
  "C1. [HIGH] cat:copy the step restates the intent text",
  "C2. [MEDIUM] cat:copy the risk list copies the outline",
  "C3. [HIGH] [upstream-inconsistency cause=upstream-gap recommend=C source=intent] cat:gap the scope is silent",
  "C4. [LOW] [upstream-inconsistency cause=upstream-gap recommend=B source=outline] cat:design two approaches",
  "C5. [MEDIUM] [upstream-inconsistency cause=upstream-gap recommend=A source=intent] cat:test no test",
  "C6. [LOW] cat:design a helper name", "C7. [LOW] a concern without any category", "<!-- end-codex-output -->"]));

// Decision log: last detail-skip record per session -> A light, C full (its first record was light);
// OLD is light but outside the period. False keys: sd_single_approach 1, sd_no_open_decision 2.
const rec = (ts, point, sid, ticket, conditions) => JSON.stringify({ version: 2, record_type: "decision", ts, point,
  session_id: sid, ticket, stage: "outline", final: { conditions, skip: false } });
const sd = (a, b) => ({ sd_single_approach: a, sd_no_open_decision: b });
fs.writeFileSync(path.join(AGS, "logs", "jev-decisions.jsonl"), lines([
  rec("2020-06-15T10:06:00.000Z", "detail-skip", SID_O, "t-o1", sd(true, false)),
  rec("2026-03-15T10:01:00.000Z", "outline-skip", SID_A, "t-a0", { so_c1: false, so_c2: true }),
  rec("2026-03-15T10:22:00.000Z", "detail-skip", SID_A, "t-a1", sd(true, false)),
  rec("2026-03-17T10:12:00.000Z", "detail-skip", SID_C, "t-c1", sd(true, false)),
  rec("2026-03-17T10:30:00.000Z", "detail-skip", SID_C, "t-c2", sd(false, false))]));

function run(file, args) {
  const r = spawnSync(process.execPath, [file, ...args], { cwd: ROOT, env: process.env, encoding: "utf8", timeout: 60000, windowsHide: true });
  return { rc: r.status, out: String(r.stdout || "").replace(/\r/g, "") };
}
const metrics = (...args) => run(BIN, args);
const present = () => assert.ok(fs.existsSync(BIN), "premise: bin/plan-review-metrics exists");
const L = (out) => out.split("\n");
// has / lacks: case-insensitive match on some line; line_has / line_lacks: a line matching the
// first pattern (case-insensitive) also matches the second (case-sensitive).
const has = (out, re) => assert.ok(L(out).some((l) => new RegExp(re, "i").test(l)), `no /${re}/ in: ${out}`);
const lacks = (out, re) => { present(); assert.ok(!L(out).some((l) => new RegExp(re, "i").test(l)), `/${re}/ in: ${out}`); };
const lineMatch = (out, sel, re) => L(out).some((l) => new RegExp(sel, "i").test(l) && new RegExp(re).test(l));
const lineHas = (out, sel, re) => assert.ok(lineMatch(out, sel, re), `no line /${sel}/ with /${re}/ in: ${out}`);
const lineLacks = (out, sel, re) => { present(); assert.ok(!lineMatch(out, sel, re), `line /${sel}/ with /${re}/ in: ${out}`); };
const N = "(^|[^0-9.])";
const E = "([^0-9]|$)";

caseBegin("fixture-step-durations-segments", "bin/plan-review-metrics");
test("fixture-step-durations-segments", async (t) => {
  const sdOut = run(SD, ["--since", SINCE, "--format", "csv"]).out;
  for (const want of ["aaaaaaaa.*detail.*,47\\.0$", "bbbbbbbb.*detail.*,26\\.0$", "cccccccc.*detail.*,33\\.0$", "aaaaaaaa.*outline.*,21\\.0$"]) {
    await t.test(`step-durations segment /${want}/`, () => assert.ok(L(sdOut).some((l) => new RegExp(`^segment,${want}`).test(l)), sdOut));
  }
  await t.test("step-durations: OLD session outside the period", () => assert.ok(!sdOut.includes("dddddddd"), sdOut));
});
caseEnd();

caseBegin("metrics-md-items", "bin/plan-review-metrics");
test("metrics-md-items", async (t) => {
  await t.test("premise: bin/plan-review-metrics exists", present);
  const { rc, out } = metrics("--since", SINCE);
  const c = (name, fn) => t.test(name, fn);
  await c("exit 0", () => assert.equal(rc, 0));
  await c("rejected alternatives citing the intent: 2/5 = 40%", () => has(out, "40(\\.0+)?%|0\\.40?([^0-9]|$)|2 ?/ ?5"));
  await c("rejected alternatives: an intent-only or a Scope-only reason is not counted (3/5)", () => lacks(out, "60(\\.0+)?%|0\\.60?([^0-9]|$)|3 ?/ ?5"));
  await c("upstream questions: 14 asked rows (auto-a excluded)", () => lineHas(out, "upstream|question", `${N}14${E}`));
  await c("upstream questions: auto-a rows are not counted (17)", () => lineLacks(out, "upstream|question", `${N}17${E}`));
  await c("re-asks: 6 (cycle, ID) pairs", () => lineHas(out, "re-?ask", `${N}6${E}`));
  await c("re-asks: neither auto-a pairs nor cross-cycle IDs count (7)", () => lineLacks(out, "re-?ask", `${N}7${E}`));
  await c("round-1 copy share: 2/7 = 28.6%", () => has(out, "28\\.[56]|0\\.28[56]?|2 ?/ ?7"));
  await c("round-1 upstream-tagged share: 3/7 = 42.9%", () => has(out, "42\\.[89]|0\\.42[89]?|3 ?/ ?7"));
  await c("round-1: the line outside the codex-output markers is not counted (3/8)", () => lacks(out, "37\\.5|0\\.375|3 ?/ ?8"));
  await c("round-1: a concern without cat: counts as unknown", () => has(out, "unknown"));
  await c("light detail: 1 session, net 47 (sum and median)", () => lineHas(out, "light", `${N}47(\\.0+)?${E}`));
  await c("light detail: C (last record full) and OLD (outside) are not light (80 / 99)", () => lineLacks(out, "light", `${N}(80|99)(\\.0+)?${E}`));
  await c("outline net: sum 45 and median 13 on one line", () => lineHas(out, `${N}45(\\.0+)?${E}`, `${N}13(\\.0+)?${E}`));
  await c("detail net: sum 106 and median 33 on one line", () => lineHas(out, `${N}106(\\.0+)?${E}`, `${N}33(\\.0+)?${E}`));
  await c("detail net: OLD's 52 is not summed in (158)", () => lacks(out, `${N}158(\\.0+)?${E}`));
  await c("detail-skip false keys: sd_single_approach 1 (last record per session)", () => has(out, "sd_single_approach[^0-9]{0,20}1([^0-9]|$)"));
  await c("detail-skip false keys: sd_no_open_decision 2", () => has(out, "sd_no_open_decision[^0-9]{0,20}2([^0-9]|$)"));
  await c("detail-skip forms: full 1", () => has(out, "full[^0-9]{0,20}1([^0-9]|$)"));
  await c("detail-skip forms: light 1", () => has(out, "light[^0-9]{0,20}1([^0-9]|$)"));
  await c("a session without an input is counted as no record (B)", () => has(out, "no[ _-]?records?"));
  await c("OLD session outside the period is not listed", () => lacks(out, "dddddddd"));
});
caseEnd();

caseBegin("metrics-csv-format", "bin/plan-review-metrics");
test("metrics-csv-format", async (t) => {
  await t.test("premise: bin/plan-review-metrics exists", present);
  const { rc, out } = metrics("--since", SINCE, "--format", "csv");
  await t.test("exit 0", () => assert.equal(rc, 0));
  await t.test("csv: every line is comma-separated", () => {
    present();
    assert.ok(out !== "" && L(out).filter((l) => l !== "").every((l) => l.includes(",")), out);
  });
  await t.test("csv: no markdown table row", () => lacks(out, "^\\|"));
  await t.test("csv: round-1 copy share present", () => has(out, "28\\.[56]|0\\.28[56]?|2 ?/ ?7"));
  await t.test("csv: detail net sum present", () => has(out, `${N}106(\\.0+)?${E}`));
});
caseEnd();

caseBegin("metrics-empty-period", "bin/plan-review-metrics");
test("metrics-empty-period", async (t) => {
  await t.test("premise: bin/plan-review-metrics exists", present);
  const md = metrics("--since", "2030-01-01");
  await t.test("md exit 0", () => assert.equal(md.rc, 0));
  await t.test("empty period: no fixture session listed", () => lacks(md.out, "aaaaaaaa|bbbbbbbb|cccccccc|dddddddd"));
  await t.test("empty period: no fixture count leaks in (47 / 106)", () => lacks(md.out, `${N}(47|106)(\\.0+)?${E}`));
  await t.test("csv exit 0", () => assert.equal(metrics("--since", "2030-01-01", "--format", "csv").rc, 0));
});
caseEnd();

caseBegin("metrics-argument-errors", "bin/plan-review-metrics");
for (const args of [[], ["--since"], ["--since", "not-a-date"], ["--since", SINCE, "--format", "xml"], ["--since", SINCE, "--bogus"]]) {
  test(`usage error exits non-zero: [${args.join(" ")}]`, () => {
    present();
    const { rc } = metrics(...args);
    assert.ok(rc !== null && rc !== 0, `rc=${rc}`);
  });
}
caseEnd();

caseBegin("metrics-read-only", "bin/plan-review-metrics");
test("metrics-read-only", async (t) => {
  const snap = () => {
    const out = [];
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else out.push(`${path.relative(ROOT, p)} ${crypto.createHash("sha1").update(fs.readFileSync(p)).digest("hex")}`);
    } };
    for (const d of [WF, PLANS, AGS]) walk(d);
    return out.sort().join("\n");
  };
  const before = snap();
  const first = metrics("--since", SINCE);
  const second = metrics("--since", SINCE);
  await t.test("exit 0", () => assert.equal(second.rc, 0));
  await t.test("inputs unchanged", () => assert.equal(snap(), before));
  await t.test("a second run prints the same", () => { present(); assert.equal(second.out, first.out); });
});
caseEnd();

caseBegin("collect-module-contract", "bin/lib/plan-review-metrics/collect.js");
test("collect-module-contract", async (t) => {
  await t.test("median: empty is null, odd takes the middle, even averages the two middles", () => {
    assert.equal(median([]), null);
    assert.equal(median([3, 1, 2]), 2);
    assert.equal(median([4, 1, 3, 2]), 2.5);
  });
  await t.test("a session with every input: each item counted from its source", () => {
    const m = collect([{ sid: SID_A, net: { outline: 21, detail: 47 } }]);
    assert.deepEqual(m.alternatives, { num: 2, den: 5, missing: 0 });
    assert.deepEqual(m.upstream, { rows: 14, reasks: 6, missing: 0 });
    assert.deepEqual(m.round1, { total: 7, copy: 2, tagged: 3, unknown: 1, missing: 0 });
    assert.deepEqual(m.skip.forms, { skip: 0, light: 1, full: 0 });
    assert.deepEqual({ sessions: m.light.sessions, sum: m.light.sum }, { sessions: 1, sum: 47 });
  });
  await t.test("a session without any input is counted as no record for every item", () => {
    const m = collect([{ sid: SID_B, net: { outline: 13, detail: 26 } }]);
    for (const k of ["alternatives", "upstream", "round1", "skip"]) assert.equal(m[k].missing, 1, k);
    assert.deepEqual({ den: m.alternatives.den, rows: m.upstream.rows, total: m.round1.total }, { den: 0, rows: 0, total: 0 });
    assert.equal(m.detailNet.sum, 26);
  });
  await t.test("last detail-skip record wins: C is full with both keys false", () => {
    const m = collect([{ sid: SID_C, net: {} }]);
    assert.deepEqual(m.skip.forms, { skip: 0, light: 0, full: 1 });
    assert.deepEqual(m.skip.falseKeys, { sd_single_approach: 1, sd_no_open_decision: 1 });
    assert.deepEqual(m.outlineNet, { sum: 0, median: null, missing: 1 });
  });
});
caseEnd();

caseBegin("render-module-contract", "bin/lib/plan-review-metrics/render.js");
test("render-module-contract", async (t) => {
  const full = collect([{ sid: SID_A, net: { outline: 21, detail: 47 } }, { sid: SID_B, net: { outline: 13, detail: 26 } }]);
  const empty = collect([{ sid: SID_B, net: {} }]);
  await t.test("md: title with since, header, separator and 12 item rows", () => {
    const md = renderMarkdown(full, "2026-03-01").split("\n");
    assert.equal(md[0], "# Plan review metrics (since 2026-03-01)");
    assert.equal(md[2], "| Item | Value | No record (sessions) |");
    assert.equal(md[3], "|---|---|---|");
    assert.equal(md.filter((l) => l.startsWith("| ")).length, 13);
    assert.ok(md.includes("| Round-1 concerns cat:copy | 2/7 = 28.6% | 1 |"), md.join("\n"));
    assert.ok(md.includes("| Detail net min (sum / median) | 73.0 / 36.5 | 0 |"), md.join("\n"));
  });
  await t.test("csv: header row, no pipe rows, a cell holding a comma is quoted", () => {
    const csv = renderCsv(full).split("\n").filter((l) => l !== "");
    assert.equal(csv[0], "item,value,no_record");
    assert.equal(csv.length, 13);
    assert.ok(!csv.some((l) => l.startsWith("|")));
    assert.ok(csv.includes("\"Re-asks: (cycle, ID) pairs asked 2+ times\",6,1"), csv.join("\n"));
  });
  await t.test("no data: a zero denominator and a missing median render as '-'", () => {
    const csv = renderCsv(empty);
    assert.ok(csv.includes("Rejected alternatives citing the intent,0/0 = -,1"), csv);
    assert.ok(csv.includes("Outline net min (sum / median),0.0 / -,1"), csv);
  });
});
caseEnd();
