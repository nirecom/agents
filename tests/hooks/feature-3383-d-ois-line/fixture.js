"use strict";
// Fixture of tests/hooks/feature-3383-d-ois-line.js (#3383 commit 6). No case markers. The caller runs isolate() first.
// A host is one temp HOME, agents-state dir and agents root (a fixture repo with origin o/r and a .env); every module
// runs in a child (probe.js) with TZ=Asia/Tokyo, so a UTC time shown in place of the local one is seen.
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { gitInit } = require("../../lib/harness");
const K = require("../../bin/feature-3228-qcd-kpi/fixture");
const P = require("../../lib/pm-state-fixture");

const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f3383-ois-")));
const MY_PC = "11111111-1111-4111-8111-111111111111";
const OTHER_PC = "22222222-2222-4222-8222-222222222222";
const HOUR = 3600 * 1000;
// NOW is 21:00 in Tokyo; T(h) is h hours before it, and clock(iso) is that time on a Tokyo clock.
const NOW = "2026-12-20T12:00:00.000Z";
const T = (h) => new Date(Date.parse(NOW) - h * HOUR - 5 * 60000).toISOString();
const clock = (iso) => new Date(Date.parse(iso) + 9 * HOUR).toISOString().slice(11, 16);
const utcClock = (iso) => iso.slice(11, 16);
const SPAWN_LOG = P.fwd(path.join(P.ROOT, "tests", "lib", "node-spawn-log.js"));

const cleanup = () => fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

const LINE = { breached: true, terms: ["abs>1"], reference: false };
const dOis = (over = {}) => K.ledgerRow({ kpi_id: "D-OIS", value: 3.7, unit: "issues", measured_at: T(9), owner_pm: "pm-fixture0001", ...over });
const failed = (over = {}) => dOis({ status: "unmeasured", value: null, reason: "fixture-gh-failed", measured_at: T(2), ...over });

let n = 0;
// host({rows, lastRead, level, keys, uninstalled}) -> {dir, home, logs, root, ledger, env(extra)}; rows null leaves no
// ledger; lastRead is "mine" (default) | "other" | "empty" | null for no file; level is the PM level in the record.
function host(o = {}) {
  const dir = path.join(TMP, `h${++n}`);
  const h = { dir, home: path.join(dir, "home"), logs: path.join(dir, "agents-state", "logs"), root: path.join(dir, "root") };
  for (const d of [h.home, h.logs, h.root, path.join(dir, "state"), path.join(dir, "plans"), path.join(dir, "transcripts")]) fs.mkdirSync(d, { recursive: true });
  gitInit(h.root);
  const r = cp.spawnSync("git", ["-C", h.root, "remote", "add", "origin", "https://github.com/o/r.git"], { encoding: "utf8", timeout: 20000 });
  assert.strictEqual(r.status, 0, r.stderr);
  const keys = { RUN_QCD_KPI: "on", RUN_AUDIT_TEST_DEBT: "on", ...o.keys };
  fs.writeFileSync(path.join(h.root, ".env"), `MAX_SESSIONS_PER_HOST=7\n${Object.entries(keys).map(([k, v]) => `${k}=${v}\n`).join("")}`);
  h.ledger = K.ledgerPathIn(h.logs);
  if (o.rows) K.writeLines(h.ledger, o.rows);
  K.writeJson(path.join(h.logs, "qcd-kpi-spike.json"), { computed_at: T(1), day: NOW.slice(0, 10), spikes: [], data_short: 0 });
  const pc = path.join(h.home, ".agents", "cron-jobs");
  K.writeJson(path.join(pc, "pc-identifier.json"), { v: 1, id: MY_PC, created_at: "2026-12-01T00:00:00.000Z" });
  const lastRead = o.lastRead === undefined ? "mine" : o.lastRead;
  if (lastRead !== null) {
    const record = lastRead === "empty" ? null : { v: 1, pc: lastRead === "mine" ? MY_PC : OTHER_PC, pm: { id: "pm-fixture0001", level: o.level || "pml1" }, at: "2026-12-01T00:00:00.000Z" };
    K.writeJson(path.join(pc, "last-read.json"), { v: 1, repo: "o/r", state: record ? "record" : "empty", record, read_at: T(9) });
  }
  if (o.uninstalled) K.writeJson(path.join(pc, "uninstalled.json"), { v: 1, at: T(5) });
  h.pins = {
    HOME: h.home, USERPROFILE: h.home, CLAUDE_CONFIG_DIR: path.join(h.home, ".claude"), AGENTS_STATE_DIR: path.join(dir, "agents-state"),
    AGENTS_MAIN_ROOT: h.root, CLAUDE_PROJECT_DIR: h.root, WORKFLOW_STATE_DIR: path.join(dir, "state"), WORKFLOW_PLANS_DIR: path.join(dir, "plans"),
    CLAUDE_TRANSCRIPT_BASE_DIR: path.join(dir, "transcripts"), TZ: "Asia/Tokyo", CONV_LANG: "english",
  };
  h.env = (extra = {}) => {
    const e = { ...process.env, ...h.pins, ...extra };
    for (const k of ["CLAUDE_CODE_SESSION_ID", "MAX_SESSIONS_PER_HOST", "RUN_QCD_KPI", "RUN_AUDIT_TEST_DEBT"]) if (!(k in extra)) delete e[k];
    return e;
  };
  return h;
}

function child(h, argv, extra) {
  const r = cp.spawnSync(process.execPath, argv, { cwd: h.root, env: h.env(extra), encoding: "utf8", timeout: 60000 });
  return { code: r.status, out: String(r.stdout || ""), err: String(r.stderr || "") };
}
// probe(h, req, extra) -> what the named call returned; a call that threw fails the case with its stderr.
function probe(h, req, extra) {
  const r = child(h, [path.join(__dirname, "probe.js"), JSON.stringify({ now: NOW, ...req })], extra);
  const why = r.err.split("\n").find((l) => /^\w*Error\b/.test(l.trim())) || r.err.slice(0, 400);
  assert.strictEqual(r.code, 0, `probe ${req.call}: ${why}`);
  return JSON.parse(r.out).out;
}
// line(h, lang) -> dOisLine's text, checked to be one non-empty line that names D-OIS.
function line(h, lang = "english") {
  const text = probe(h, { call: "line", lang }, { CONV_LANG: lang });
  assert.ok(typeof text === "string" && text.trim() !== "" && !/[\r\n]/.test(text), `one line, got ${JSON.stringify(text)}`);
  assert.ok(text.includes("D-OIS"), text);
  return text;
}
const block = (h, opts, extra) => probe(h, { call: "block", opts }, extra);
// started(h, req) -> the child processes one probe call starts, read from the spawn log.
function started(h, req) {
  const log = path.join(h.dir, `spawn-${++n}.log`);
  probe(h, req, { NODE_OPTIONS: `--require ${SPAWN_LOG}`, TEST_NODE_SPAWN_LOG: log });
  const rows = fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  assert.strictEqual(rows.filter((r) => r.fn === "main").length, 1, "premise: the spawn log is live");
  return rows.filter((r) => r.fn !== "main").map((r) => [r.cmd, ...r.args].join(" "));
}
const unreadable = (h) => { fs.rmSync(h.ledger, { force: true }); fs.mkdirSync(h.ledger); };

// seedPm(h, {repo, pml2, plain}) -> the sid of a PM (or, with plain, a workflow session) in the host's state dir.
function seedPm(h, o = {}) {
  const saved = process.env.WORKFLOW_STATE_DIR;
  process.env.WORKFLOW_STATE_DIR = h.pins.WORKFLOW_STATE_DIR;
  try {
    const sid = P.uuid(0x33840000 + (++n));
    if (o.plain) { P.seedState(sid, { wfInit: "complete" }); return sid; }
    const pm = P.pm({ id: `pm-ois${String.fromCharCode(97 + (n % 26))}aaaaaa`, name: `PM-ois${n}`, issues: [101], archived_at: o.archived || null });
    if (o.repo !== null) pm.repo = o.repo || "o/r";
    if (o.pml2) pm.pml2 = { repos: [{ repo: "o/r", at: "2026-12-02T00:00:00.000Z" }], all: null };
    P.seedPm(sid, pm);
    return sid;
  } finally { process.env.WORKFLOW_STATE_DIR = saved; }
}

module.exports = { K, P, TMP, NOW, T, clock, utcClock, LINE, dOis, failed, host, child, probe, line, block, started, unreadable, seedPm, cleanup };
