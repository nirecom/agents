"use strict";
// A temporary home per case and child processes that run a code text against the two modules, for
// tests/hooks/feature-3383-cron-jobs-files.js. Requiring this file pins the environment.

const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isolate, gitInit } = require("../../lib/harness");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cron-files-3383-"));
const LIB = path.join(__dirname, "..", "..", "..", "hooks", "lib");
const FILES = path.join(LIB, "cron-jobs", "files.js");
const LOCK = path.join(LIB, "cron-jobs", "lock.js");
const LOAD_ENV = path.join(LIB, "load-env.js");
// Loaded inside each case, so a missing module fails every case by name.
const F = () => require(FILES);
const L = () => require(LOCK);
const liveness = require(path.join(LIB, "owner-liveness.js")).ownerLiveness;
for (const k of ["CRON_JOBS_SCHEDULE", "RUN_QCD_KPI", "RUN_AUDIT_TEST_DEBT", "CRON_JOBS_RUN_ID"]) delete process.env[k];

function cleanup() {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

let seq = 0;
// freshHome() — a new empty home, state directory and main checkout; this process and later children use them.
function freshHome() {
  const dir = path.join(TMP, `h${++seq}`);
  const at = { dir, home: path.join(dir, "home"), state: path.join(dir, "state"), root: path.join(dir, "root") };
  for (const d of [at.home, at.state, at.root]) fs.mkdirSync(d, { recursive: true });
  Object.assign(process.env, { HOME: at.home, USERPROFILE: at.home, AGENTS_STATE_DIR: at.state, AGENTS_MAIN_ROOT: at.root });
  return at;
}

const PRELUDE = `
const fs = require("node:fs");
const F = () => require(${JSON.stringify(FILES)});
const L = () => require(${JSON.stringify(LOCK)});
const LOAD_ENV = ${JSON.stringify(LOAD_ENV)};
const out = (v) => fs.writeSync(1, JSON.stringify(v));
const waitFor = (f) => { for (let i = 0; i < 6000 && !fs.existsSync(f); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); };
`;
const wrap = (code) => `${PRELUDE}\n(async () => {\n${code}\n})().catch((e) => { console.error(e); process.exit(70); });`;

// child(code) -> {status, json, stderr}: the code runs once in this case's home.
function child(code, env) {
  const r = spawnSync(process.execPath, ["-e", wrap(code)], { encoding: "utf8", timeout: 30000, windowsHide: true, env: { ...process.env, ...env } });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* reported through stderr and status */ }
  return { status: r.status, json, stderr: r.stderr };
}

// start(code) -> {done: Promise<{status, json, stderr}>}: the same, without waiting.
function start(code) {
  const p = spawn(process.execPath, ["-e", wrap(code)], { timeout: 60000, windowsHide: true, env: { ...process.env } });
  let out = "";
  let stderr = "";
  p.stdout.on("data", (d) => { out += d; });
  p.stderr.on("data", (d) => { stderr += d; });
  const st = { closed: false };
  st.done = new Promise((resolve) => p.on("close", (status) => {
    st.closed = true;
    let json = null;
    try { json = JSON.parse(out); } catch { /* reported through stderr and status */ }
    resolve({ status, json, stderr });
  }));
  return st;
}

// together(n, code, dir) — n processes: `go` releases them at once, `mark()` in the code reports
// one as finished, and `hold()` keeps it alive until every one has reported or ended.
async function together(n, code, dir) {
  const sync = path.join(dir, `sync${++seq}`);
  fs.mkdirSync(sync);
  const js = (name) => JSON.stringify(path.join(sync, name));
  const text = `
const mark = () => fs.writeFileSync(${js("mark.")} + process.pid, "");
const hold = () => waitFor(${js("end")});
fs.writeFileSync(${js("ready.")} + process.pid, "");
waitFor(${js("go")});
${code}`;
  const runs = Array.from({ length: n }, () => start(text));
  const until = async (prefix) => {
    const count = () => fs.readdirSync(sync).filter((f) => f.startsWith(prefix)).length;
    for (let i = 0; i < 2500 && count() < n && runs.some((r) => !r.closed); i++) await new Promise((r) => setTimeout(r, 10));
  };
  await until("ready.");
  fs.writeFileSync(path.join(sync, "go"), "");
  await until("mark.");
  fs.writeFileSync(path.join(sync, "end"), "");
  return Promise.all(runs.map((r) => r.done));
}

const text = (p) => fs.readFileSync(p, "utf8");
const json = (p) => JSON.parse(text(p));
function put(p, body) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, body);
  return p;
}
const ok = (r) => { assert.equal(r.status, 0, r.stderr); return r.json; };

module.exports = { cleanup, freshHome, child, start, together, gitInit, text, json, put, ok, F, L, liveness };
