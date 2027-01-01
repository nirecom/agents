"use strict";
// Shared fixture of tests/bin/feature-3383-{reconcile,legacy-timers}.js and feature-3228-cron-jobs.js. Not a test on its own.
// Requiring it re-points HOME, the state, plans and config dirs into one temp tree, before any module of the
// repo is loaded. A child process inherits that tree through FX_TMP and does not remove it.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const OWNER = !process.env.FX_TMP;
const TMP = OWNER ? fs.mkdtempSync(path.join(os.tmpdir(), "fx3383-")) : process.env.FX_TMP;
const at = (...p) => path.join(TMP, ...p);
const DIRS = {
  HOME: "home", USERPROFILE: "home", AGENTS_STATE_DIR: "state", WORKFLOW_PLANS_DIR: "plans", WORKFLOW_STATE_DIR: "wf-state",
  AGENTS_MAIN_ROOT: "config", RUN_ALL_CACHE_DIR: "cache", CLAUDE_TRANSCRIPT_BASE_DIR: "transcripts",
};
const CLEARED = ["CRON_JOBS_RUN_ID", "CLAUDE_CODE_SESSION_ID", "CRON_JOBS_SCHEDULE", "RUN_QCD_KPI", "RUN_AUDIT_TEST_DEBT",
  "CRON_JOBS_NODE", "CRON_JOBS_BASH", "AGENTS_BASH_PATH", "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"];
for (const [name, leaf] of Object.entries(DIRS)) {
  fs.mkdirSync(at(leaf), { recursive: true });
  process.env[name] = at(leaf);
}
for (const name of CLEARED) delete process.env[name];
process.env.TZ = "UTC";
process.env.FX_TMP = TMP;
if (OWNER) process.on("exit", () => fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const { gitInit } = require("../../lib/harness");
const { ROOT, load } = require("../../lib/pm-state-fixture");

const REPO = at("repo");
if (OWNER) gitInit(REPO);

const PC_DIR = at("home", ".agents", "cron-jobs");
const LOGS = at("state", "logs");
const MARKER = path.join(LOGS, "cron-jobs-install.json");
const OLD_MARKER = path.join(LOGS, "nightly-install.json");
const JOB_LOG = path.join(LOGS, "cron-jobs.jsonl");
const UNINSTALLED = path.join(PC_DIR, "uninstalled.json");
const LAST_READ = path.join(PC_DIR, "last-read.json");
const SCHEDULER_FILE = at("scheduler.json");
const TIMES = ["3:00", "15:00"];
const COMMAND = { node: "/fx/node", root: "/fx/agents", bash: "/fx/bash" };
const NEW_NAMES = ["cron-jobs", "cron-jobs.a", "cron-jobs.b"];

const readJson = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null);
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
}
const jobLogRows = () => (fs.existsSync(JOB_LOG) ? fs.readFileSync(JOB_LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

function reset() {
  for (const dir of [at("home", ".agents"), at("state"), SCHEDULER_FILE, at("config", ".env")]) fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(LOGS, { recursive: true });
  fs.mkdirSync(PC_DIR, { recursive: true });
}

// timer(name, over) -> one `list` entry in the wanted shape; over replaces fields.
const timer = (name, over = {}) => Object.assign({ scheduler: "task-scheduler", name, state: "loaded", times: TIMES.slice(), command: { ...COMMAND } }, over);
const launchd = (name, over = {}) => timer(name, { scheduler: "launchd", ...over });
const STALE = { times: ["1:00"] };
const marker = (name, over = {}) => ({ v: 1, ts: "2026-12-01T00:00:00.000Z", scheduler: "task-scheduler", name, times: TIMES.slice(), ...COMMAND, repo: null, ...over });

const timeText = (t) => (typeof t === "string" ? t : `${t.h}:${String(t.m).padStart(2, "0")}`);
const timesOf = (v) => (typeof v === "string" ? v.split(";").map((s) => s.trim()) : v.map(timeText));

// The scheduler of the seams note, kept in a file so that a stopped child process leaves its state behind.
// opts: listFails | listFailsAfterRegister | registerFails | registerTimesOut | markDuringRegister | releaseLeaves:[name] | registersTo:<scheduler> |
// stop:{op, when:"before"|"after"} which ends the process with exit code 41.
// release({keep}) keeps the one timer whose scheduler and name both match, and refuses any other form of keep.
const idOf = (t) => `${t.scheduler}:${t.name}`;
const KEEP = /^(task-scheduler|launchd|systemd|crontab):cron-jobs(\.[ab])?$/;
function fakeScheduler(opts = {}) {
  const read = () => readJson(SCHEDULER_FILE) || { timers: [], calls: [] };
  const change = (fn) => { const s = read(); fn(s); writeJson(SCHEDULER_FILE, s); return s; };
  const stop = (op, when) => { if (opts.stop && opts.stop.op === op && opts.stop.when === when) process.exit(41); };
  return {
    list() {
      change((s) => s.calls.push({ op: "list" }));
      if (opts.listFails || (opts.listFailsAfterRegister && read().calls.some((c) => c.op === "register"))) return { ok: false, timers: [], reason: "fixture: cannot inspect" };
      return { ok: true, timers: read().timers, reason: null };
    },
    register(args) {
      stop("register", "before");
      change((s) => s.calls.push({ op: "register", args }));
      if (opts.markDuringRegister) writeJson(UNINSTALLED, { v: 1, at: new Date().toISOString() });
      if (opts.registerTimesOut) return { ok: false, timedOut: true, exitCode: null, output: "fixture: timed out" };
      if (opts.registerFails) return { ok: false, timedOut: false, exitCode: 1, output: "fixture: register failed" };
      change((s) => {
        const known = s.timers.find((t) => t.name === args.name) || s.timers[0];
        const scheduler = opts.registersTo || (known ? known.scheduler : args.name === "cron-jobs" ? "task-scheduler" : "launchd");
        s.timers = s.timers.filter((t) => idOf(t) !== idOf({ scheduler, name: args.name }));
        s.timers.push(timer(args.name, { scheduler, times: timesOf(args.times), command: { node: args.node, root: COMMAND.root, bash: args.bash } }));
      });
      stop("register", "after");
      return { ok: true, timedOut: false, exitCode: 0, output: "" };
    },
    release(args = {}) {
      stop("release", "before");
      const leaves = opts.releaseLeaves || [];
      const refused = Boolean(args.keep) && !KEEP.test(args.keep);
      const s = change((v) => {
        v.calls.push({ op: "release", args });
        if (!refused) v.timers = v.timers.filter((t) => idOf(t) === args.keep || leaves.includes(t.name));
      });
      if (refused) return { ok: false, leftovers: [], output: `fixture: bad --keep ${args.keep}` };
      if (!args.keep) for (const f of [MARKER, OLD_MARKER]) fs.rmSync(f, { force: true });
      stop("release", "after");
      const leftovers = s.timers.filter((t) => idOf(t) !== args.keep).map(({ scheduler, name }) => ({ scheduler, name }));
      return { ok: leftovers.length === 0, leftovers, output: "" };
    },
  };
}

const seedTimers = (...timers) => writeJson(SCHEDULER_FILE, { timers, calls: [] });
const timers = () => (readJson(SCHEDULER_FILE) || { timers: [] }).timers;
const calls = (op) => (readJson(SCHEDULER_FILE) || { calls: [] }).calls.filter((c) => (op ? c.op === op : c.op !== "list"));
const nameState = () => timers().map((t) => `${t.name}:${t.state}`).sort();
const ids = () => timers().map(idOf);

// decide(action) -> a decideHost stand-in. Like the real one it answers `release` while the uninstalled mark is there.
const decide = (action, seen) => (args) => {
  if (seen) seen.push(args);
  if (fs.existsSync(UNINSTALLED)) return { action: "release", reason: "uninstalled: fixture mark", record: null };
  return { action, reason: `record: fixture ${action}`, record: null };
};
const noRequests = () => ({ processed: 0, remaining: 0 });

const CHILD = path.join(__dirname, "child.js");
const childResult = (r) => ({ status: r.status, stderr: String(r.stderr || ""), result: readJson(at("child-result.json")) });

// runChild(spec) -> {status, stderr, result}: one reconcile in its own process; spec is read by ./child.js.
function runChild(spec) {
  fs.rmSync(at("child-result.json"), { force: true });
  return childResult(spawnSync(process.execPath, [CHILD, JSON.stringify(spec)], { cwd: TMP, encoding: "utf8", timeout: 60000, windowsHide: true }));
}

function startChild(spec) {
  fs.rmSync(at("child-result.json"), { force: true });
  const child = spawn(process.execPath, [CHILD, JSON.stringify(spec)], { cwd: TMP, timeout: 60000, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (d) => { stderr += d; });
  return new Promise((resolve) => child.on("close", (status) => resolve(childResult({ status, stderr }))));
}

module.exports = {
  TMP, at, ROOT, load, REPO, PC_DIR, LOGS, MARKER, OLD_MARKER, JOB_LOG, UNINSTALLED, LAST_READ, TIMES, COMMAND, NEW_NAMES, STALE,
  readJson, writeJson, jobLogRows, reset, timer, launchd, marker, fakeScheduler, seedTimers, timers, calls, nameState, ids, decide,
  noRequests, runChild, startChild,
};
