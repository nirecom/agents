"use strict";
// A temporary repository with its own bare origin, a git that records its calls, and two racing
// writers, for tests/bin/feature-3383-primary-host.js. Requiring this file pins the environment.

const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isolate, gitInit } = require("../../lib/harness");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "primary-host-3383-"));
const HOME = path.join(TMP, "home");
const STATE = path.join(TMP, "state");
for (const d of [HOME, STATE, path.join(TMP, "root")]) fs.mkdirSync(d);
Object.assign(process.env, { HOME, USERPROFILE: HOME, AGENTS_STATE_DIR: STATE, AGENTS_MAIN_ROOT: path.join(TMP, "root") });
for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_SSH_COMMAND", "CRON_JOBS_RUN_ID"]) delete process.env[k];

function cleanup() {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

const MODULE = path.join(__dirname, "..", "..", "..", "bin", "lib", "cron-jobs", "primary-host.js");
// Loaded inside each case, so a missing module fails every case by name.
const P = () => require(MODULE);
const REF = "refs/agents/repo-primary-host";
const MINE = "11111111-2222-4333-8444-555555555555";
const OTHER = "99999999-8888-4777-8666-555555555555";
const record = (pc = MINE, level = "pml1") => ({ v: 1, pc, pm: { id: "pm-abcdefghij", level }, at: "2026-01-10T08:00:00.000Z" });
const slashed = (p) => p.replace(/\\/g, "/");

function git(dir, args, input) {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", input, timeout: 30000 });
  if (r.status !== 0) throw new Error(`fixture git ${args.join(" ")}: ${r.stderr || r.error}`);
  return r.stdout.trim();
}

let seq = 0;
function fixture({ origin = true } = {}) {
  const dir = path.join(TMP, `f${++seq}`);
  const bare = path.join(dir, "origin.git");
  const repo = path.join(dir, "repo");
  fs.mkdirSync(repo, { recursive: true });
  gitInit(repo);
  const done = spawnSync("git", ["init", "-q", "--bare", bare], { encoding: "utf8", timeout: 30000 });
  assert.equal(done.status, 0, done.stderr);
  if (origin) git(repo, ["remote", "add", "origin", slashed(bare)]);
  const calls = [];
  const real = (args, o = {}) => spawnSync("git", args, { cwd: o.cwd, env: o.env, input: o.input, timeout: o.timeout, encoding: "utf8", windowsHide: true });
  const deps = { git: (args, o) => { calls.push({ args, o: o || {} }); return real(args, o); } };
  // A git that answers `verb` itself and passes every other command on.
  const failing = (verb, answer) => ({ git: (args, o) => (args.includes(verb) ? answer(() => real(args, o)) : real(args, o)) });
  return {
    bare, repo, calls, deps, failing,
    ran: (verb) => calls.filter((c) => c.args.includes(verb)),
    refs: () => git(bare, ["for-each-ref", "--format=%(refname)"]).split("\n").filter(Boolean),
    blob: () => git(bare, ["cat-file", "blob", REF]),
    plant: (text) => git(bare, ["update-ref", REF, git(bare, ["hash-object", "-w", "--stdin"], text)]),
    read: (d = deps) => P().readRecord({ repoDir: repo }, d),
    write: (rec, expectedOid, d = deps) => P().writeRecord({ repoDir: repo, record: rec, expectedOid }, d),
  };
}

const RACER = `
const fs = require("node:fs");
const [mod, repoDir, barrier, oid, rec] = process.argv.slice(2);
const P = require(mod);
fs.writeFileSync(barrier + "." + process.pid, "");
while (!fs.existsSync(barrier)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
Promise.resolve(P.writeRecord({ repoDir, record: JSON.parse(rec), expectedOid: JSON.parse(oid) }))
  .then((r) => process.stdout.write(JSON.stringify({ pushed: r.pushed })));
`;

// race(name, repoDir, oid, records) -> [{code, out, err}], one process per record, released together.
async function race(name, repoDir, oid, records) {
  const file = path.join(TMP, "racer.js");
  fs.writeFileSync(file, RACER);
  const barrier = path.join(TMP, `barrier-${name}`);
  let closed = 0;
  const runs = records.map((rec) => new Promise((resolve) => {
    const child = spawn(process.execPath, [file, MODULE, repoDir, barrier, JSON.stringify(oid === undefined ? null : oid), JSON.stringify(rec)], { timeout: 60000, windowsHide: true });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("close", (code) => { closed++; resolve({ code, out, err }); });
  }));
  const ready = () => fs.readdirSync(TMP).filter((n) => n.startsWith(`barrier-${name}.`)).length;
  for (let i = 0; i < 2000 && ready() + closed < records.length; i++) await new Promise((r) => setTimeout(r, 10));
  fs.writeFileSync(barrier, "");
  return Promise.all(runs);
}

module.exports = { cleanup, fixture, git, race, record, slashed, P, REF, MINE, OTHER, TMP, HOME, STATE };
