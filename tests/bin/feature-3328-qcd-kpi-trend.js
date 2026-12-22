"use strict";
// Tests: bin/lib/qcd-kpi/daily/trend-html.js, bin/lib/qcd-kpi/daily/commands.js, bin/lib/qcd-kpi/cli.js
// Tags: TL2, scope:issue-specific, qcd-kpi, issue-3328, trend, report, cli, malformed-input, security
// #3328 S12/S13: `qcd-kpi trend [--out]` renders the daily store as one self-contained HTML (inline SVG, no external
// src/href/import), from the store's oldest day, marks XmR outliers, puts merged-PR titles (escaped) in point
// <title>s, and never launches gh or git (a `node -r` preload logs every launch). `qcd-kpi report` prints the pml2
// block with no byte cap. Assumed: an outlier point carries a class containing "outlier"; merged-PR notes are
// store rows {kpi: "PR", sub: "merged", value: [{number, title}]}.
// TL3 gap: how a browser draws the SVG and the hover itself.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, beforeEach, test } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("./feature-3228-qcd-kpi/fixture");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "qcd-trend-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });
const STATE = path.join(TMP, "agents-state");
const LOGS = path.join(STATE, "logs");
const CFG = path.join(TMP, "cfg");
const HOME = path.join(TMP, "home");
const SPAWN_LOG = path.join(TMP, "spawned.txt");
const PRELOAD = path.join(__dirname, "feature-3328-qcd-kpi-trend", "no-spawn.js");
const STORE = path.join(LOGS, "qcd-kpi-daily.jsonl");
const DEFAULT_OUT = path.join(LOGS, "qcd-kpi-trend.html");
for (const d of [CFG, HOME]) fs.mkdirSync(d, { recursive: true });
beforeEach(() => { fs.rmSync(LOGS, { recursive: true, force: true }); fs.mkdirSync(LOGS, { recursive: true }); fs.rmSync(SPAWN_LOG, { force: true }); });

function cli(args) {
  const env = Object.assign({}, process.env, { AGENTS_STATE_DIR: STATE, AGENTS_MAIN_ROOT: CFG, TEST_SPAWN_LOG: SPAWN_LOG, HOME, USERPROFILE: HOME,
    CLAUDE_CONFIG_DIR: path.join(TMP, "no-sessions", ".claude"), CONV_LANG: "english" });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, ["-r", PRELOAD, F.CLI, ...args], { cwd: TMP, env, encoding: "utf8", timeout: 60000 });
  return { status: r.status, stdout: String(r.stdout || ""), stderr: String(r.stderr || "") };
}
const pad = (n) => String(n).padStart(2, "0");
function days(from, count) {
  const [y, m, d] = from.split("-").map(Number);
  return Array.from({ length: count }, (_, i) => { const t = new Date(y, m - 1, d + i, 12); return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`; });
}
const row = (kpi, sub, day, value) => ({ kpi, sub, day, value, status: "measured", tz: "Asia/Tokyo", computed_at: "2026-12-22T00:00:00.000Z" });
const DAYS = days("2026-11-20", 32); // 2026-11-20 .. 2026-12-21
const NOISE = [1, 2, 1, 3, 2, 1, 2, 1, 2, 3, 1, 2, 1, 2];
// store(o) -> writes the store: D-OIS.in / .out over DAYS (o.spike puts 10 on 2026-12-10), one merged-PR note, o.extra lines.
function store(o = {}) {
  const rows = [];
  DAYS.forEach((d, i) => {
    rows.push(row("D-OIS", "in", d, o.flat ? 2 : d === "2026-12-10" && o.spike ? 10 : NOISE[i % 14]));
    rows.push(row("D-OIS", "out", d, o.flat ? 2 : NOISE[(i + 3) % 14]));
  });
  rows.push(row("PR", "merged", "2026-12-10", [{ number: 40, title: o.title || "fix: fixture trend title" }]));
  F.writeLines(STORE, [...rows, ...(o.extra || [])]);
}
const spawned = () => (fs.existsSync(SPAWN_LOG) ? fs.readFileSync(SPAWN_LOG, "utf8").split("\n").filter(Boolean) : []);
const html = () => fs.readFileSync(DEFAULT_OUT, "utf8");
const usageListsTrend = () => /qcd-kpi trend/.test(cli(["--help"]).stdout + cli(["--help"]).stderr);

caseBegin("trend-self-contained", "bin/lib/qcd-kpi/daily/trend-html.js");
test("3328 S12: trend writes one HTML to <logDir>/qcd-kpi-trend.html with inline SVG and nothing external", () => {
  assert.ok(usageListsTrend(), "the usage text lists trend");
  store({ spike: true });
  const r = cli(["trend"]);
  assert.strictEqual(r.status, 0, r.stderr);
  const h = html();
  assert.match(h, /^\s*<!doctype html/i);
  assert.match(h, /<svg\b/i);
  assert.doesNotMatch(h, /\b(?:src|href)\s*=\s*["']?(?!#|data:)[^"'\s>]/i, "no external src / href");
  assert.doesNotMatch(h, /@import|url\(\s*["']?(?:https?:|\/\/)/i, "no external style or font");
});
test("3328 S12: --out writes to that path instead of the default", () => {
  store();
  const out = path.join(TMP, "elsewhere", "t.html");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const r = cli(["trend", "--out", out]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(out, "utf8"), /<svg\b/i);
  assert.ok(!fs.existsSync(DEFAULT_OUT), "the default file is not written");
});
test("3328 S12: trend never launches gh or git", () => {
  store({ spike: true });
  assert.strictEqual(cli(["trend"]).status, 0);
  assert.deepStrictEqual(spawned().filter((c) => c === "gh" || c === "git"), []);
});
caseEnd();

caseBegin("trend-range-outliers-titles", "bin/lib/qcd-kpi/daily/trend-html.js");
test("3328 S12: the chart starts at the store's oldest day and is not cut to 14 days", () => {
  store();
  assert.strictEqual(cli(["trend"]).status, 0);
  const h = html();
  assert.ok(h.includes("2026-11-20"), "oldest day shown");
  assert.ok(h.includes("2026-11-25"), "a day more than 14 days back is shown");
  assert.ok(!h.includes("2026-11-19"), "no day before the store's oldest");
});
test("3328 S12: an XmR outlier is marked; a flat series has no mark", () => {
  store({ spike: true });
  assert.strictEqual(cli(["trend"]).status, 0);
  const marks = [...html().matchAll(/<circle class="([^"]*)"[^>]*><title>([^<]*)<\/title>/g)].map((m) => ({ cls: m[1], title: m[2] }));
  const point = (head) => {
    const hit = marks.filter((p) => p.title === head || p.title.startsWith(`${head} `));
    assert.strictEqual(hit.length, 1, `one point titled ${head}`);
    return hit[0];
  };
  assert.match(point("2026-12-10 D-OIS.in=10").cls, /\boutlier\b/, "the spike point is marked");
  assert.doesNotMatch(point("2026-12-10 D-OIS.out=3").cls, /\boutlier\b/, "the same day's in-range point is not marked");
  store({ flat: true });
  assert.strictEqual(cli(["trend"]).status, 0);
  assert.doesNotMatch(html(), /class="[^"]*outlier[^"]*"/);
});
test("3328 S12: a point's <title> carries the merged-PR title of its day", () => {
  const byDay = { "2026-12-10": "fix: fixture trend title", "2026-12-15": "feat: second day title" };
  store({ extra: [row("PR", "merged", "2026-12-15", [{ number: 41, title: byDay["2026-12-15"] }])] });
  assert.strictEqual(cli(["trend"]).status, 0);
  const titles = [...html().matchAll(/<title>([^<]*)<\/title>/g)].map((m) => m[1]);
  for (const [day, own] of Object.entries(byDay)) {
    const points = titles.filter((t) => t.startsWith(`${day} D-OIS.`));
    assert.strictEqual(points.length, 2, `${day} has its in and out points`);
    for (const t of points) assert.ok(t.includes(own), `${day} point carries its day's PR title: ${t}`);
    const strays = titles.filter((t) => t.includes(own) && !t.startsWith(`${day} `));
    assert.deepStrictEqual(strays, [], `"${own}" appears only on ${day}`);
  }
});
test("3328 S12 security: a merged-PR title is HTML-escaped", () => {
  store({ title: "a <b onmouseover=x> & c" });
  assert.strictEqual(cli(["trend"]).status, 0);
  const h = html();
  assert.ok(h.includes("a &lt;b onmouseover=x&gt; &amp; c"), "escaped title present");
  assert.ok(!h.includes("<b onmouseover=x>"), "raw markup absent");
});
// Assumed: a weekly D-OIS bucket (Monday start) has a <title> "week <monday> in=<sum> out=<sum>", and a balance point
// (cumulative in - out from the store's oldest day) a <title> holding its day and "balance=<n>".
test("3328 S12: D-OIS draws the weekly in / out sums and the running balance from known daily values", () => {
  const two = days("2026-12-07", 14); // Mon 2026-12-07 .. Sun 2026-12-20
  const inV = two.map((d, i) => (i < 7 ? (d === "2026-12-07" ? 3 : 1) : 2)); // week sums 9 and 14
  const outV = two.map((d, i) => (i < 7 ? (d === "2026-12-09" ? 2 : 0) : 1)); // week sums 2 and 7
  F.writeLines(STORE, two.flatMap((d, i) => [row("D-OIS", "in", d, inV[i]), row("D-OIS", "out", d, outV[i])]));
  const r = cli(["trend"]);
  assert.strictEqual(r.status, 0, r.stderr);
  const h = html();
  const titles = [...h.matchAll(/<title>([^<]*)<\/title>/g)].map((m) => m[1]);
  const has = (re, what) => assert.ok(titles.some((t) => re.test(t)), `${what} not among the <title>s: ${titles.slice(0, 40).join(" | ")}`);
  has(/week 2026-12-07\b.*\bin=9\b.*\bout=2\b/, "week 2026-12-07 in=9 out=2");
  has(/week 2026-12-14\b.*\bin=14\b.*\bout=7\b/, "week 2026-12-14 in=14 out=7");
  for (const [d, b] of [["2026-12-07", 3], ["2026-12-09", 3], ["2026-12-13", 7], ["2026-12-20", 14]]) {
    has(new RegExp(`${d}\\b.*\\bbalance=${b}(?!\\d)`), `${d} balance=${b}`);
  }
  assert.ok(!titles.some((t) => /balance=/.test(t) && /\b2026-12-06\b/.test(t)), "no balance before the store's oldest day");
});
test("3328 S12: a day without a measured D-OIS.in and .out is counted in the week title and has no balance point", () => {
  const week = days("2026-12-07", 7); // Mon .. Sun
  const gap = (sub, day) => Object.assign(row("D-OIS", sub, day, null), { status: "missing" });
  // 12-09: out is missing; 12-10: neither side has a row; 12-11: a measured zero day.
  const rows = week.filter((d) => d !== "2026-12-10").flatMap((d) => {
    const v = d === "2026-12-11" ? 0 : 1;
    return [row("D-OIS", "in", d, v), d === "2026-12-09" ? gap("out", d) : row("D-OIS", "out", d, v)];
  });
  const full = days("2026-12-14", 7).flatMap((d) => [row("D-OIS", "in", d, 1), row("D-OIS", "out", d, 1)]);
  F.writeLines(STORE, [...rows, ...full]);
  const r = cli(["trend"]);
  assert.strictEqual(r.status, 0, r.stderr);
  const h = html();
  assert.match(h, /<title>week 2026-12-07 in=5 out=4 \(2 days not measured\)<\/title>/);
  assert.match(h, /<title>week 2026-12-14 in=7 out=7<\/title>/);
  const chart = h.split("D-OIS balance (in - out)</h2>")[1].split("</svg>")[0];
  const pointDays = [...chart.matchAll(/<title>(\d{4}-\d\d-\d\d) balance=/g)].map((m) => m[1]);
  const measured = days("2026-12-07", 14).filter((d) => d !== "2026-12-09" && d !== "2026-12-10");
  assert.deepStrictEqual(pointDays, measured);
  assert.strictEqual(chart.match(/<polyline class="line" points="([^"]*)"/)[1].split(" ").length, measured.length, "the line has the same points");
});
test("3328 S12 malformed: a corrupt store line is skipped and the chart still renders", () => {
  store({ extra: ["{not json"] });
  const r = cli(["trend"]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(html(), /<svg\b/i);
});
caseEnd();

caseBegin("report-pml2-uncapped", "bin/lib/qcd-kpi/cli.js");
test("3328 S13: report prints the pml2 block with no 2048-byte cap", () => {
  const fresh = new Date(Date.now() - 3600 * 1000).toISOString();
  const rows = Array.from({ length: 40 }, (_, i) => F.ledgerRow({ kpi_id: `Z${i}`, unit: "h", value: 99999, owner_pm: "pm-longowner0001",
    measured_at: fresh, hard: { breached: true, terms: ["abs"], reference: false } }));
  F.writeLines(F.ledgerPathIn(LOGS), rows);
  const r = cli(["report"]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /^\[qcd-kpi qcd_max_fixer_sessions=/);
  assert.ok(Buffer.byteLength(r.stdout, "utf8") > 2048, `${Buffer.byteLength(r.stdout, "utf8")} bytes`);
  for (let i = 0; i < 40; i++) assert.match(r.stdout, new RegExp(`^Z${i} HARD`, "m"), `Z${i}`);
  assert.deepStrictEqual(spawned().filter((c) => c === "gh" || c === "git"), []);
});
caseEnd();
