"use strict";
// Shared fixture of the #3380 spawn command and hook tests; not a test on its own, no case markers.
// makeWorld() builds one throwaway checkout (a copy of bin/ and hooks/ under a fresh `git init`, so the
// command under test finds its own main worktree and .env there), one target repo with a linked
// worktree, and a stub `claude`. world.fresh() gives each case its own home, state, plans and stub dir.
// The real claude is out of reach: CLAUDE_BIN names the stub and PATH loses every folder holding one.

const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { gitInit } = require("../../lib/harness");
const { testCacheBase } = require("../../lib/test-cache-base");
const P = require("../../lib/pm-state-fixture");

const SOURCE = path.resolve(__dirname, "..", "..", "..");
const IS_WIN = process.platform === "win32";
const fwd = (p) => String(p).replace(/\\/g, "/");
const samePath = (a, b) => {
  const norm = (p) => { const r = fwd(fs.realpathSync.native(p)); return IS_WIN ? r.toLowerCase() : r; };
  return norm(a) === norm(b);
};

function sh(file, args) {
  const r = spawnSync(file, args, { encoding: "utf8", windowsHide: true, timeout: 60000 });
  assert.strictEqual(r.status, 0, `fixture: ${file} ${args.join(" ")}: ${r.stderr || r.error}`);
}

// launcherExe() -> the compiled Windows launcher, cached by its source.
function launcherExe() {
  const src = path.join(__dirname, "claude-launcher.cs");
  const key = crypto.createHash("sha256").update(fs.readFileSync(src)).digest("hex").slice(0, 16);
  const out = path.join(testCacheBase(), "spawn-claude-stub", key, "claude.exe");
  if (fs.existsSync(out)) return out;
  const win = process.env.WINDIR || process.env.SystemRoot || "C:\\Windows";
  const csc = ["Framework64", "Framework"].map((f) => path.join(win, "Microsoft.NET", f, "v4.0.30319", "csc.exe")).find((p) => fs.existsSync(p));
  assert.ok(csc, "fixture: csc.exe (.NET Framework 4) not found; the claude stub cannot be built");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tmp = path.join(path.dirname(out), `${process.pid}-${crypto.randomBytes(4).toString("hex")}.exe`);
  sh(csc, ["-nologo", "-target:exe", "-optimize+", `-out:${tmp}`, src]);
  try { fs.renameSync(tmp, out); } catch (e) { if (!fs.existsSync(out)) throw e; }
  return out;
}

function buildClaude(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const stub = path.join(__dirname, "claude-stub.js");
  const bin = path.join(dir, IS_WIN ? "claude.exe" : "claude");
  if (IS_WIN) {
    fs.copyFileSync(launcherExe(), bin);
    fs.writeFileSync(path.join(dir, "claude.conf"), `${process.execPath}\n${stub}\n`);
  } else {
    fs.writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${stub}" "$@"\n`, { mode: 0o755 });
  }
  return bin;
}

// safePath() -> the inherited PATH without the folders where a real claude sits.
function safePath() {
  const raw = Object.entries(process.env).find(([k]) => k.toUpperCase() === "PATH")[1];
  const holds = (d) => ["claude", "claude.exe", "claude.cmd"].some((n) => fs.existsSync(path.join(d, n)));
  return raw.split(path.delimiter).filter((d) => d && !holds(d)).join(path.delimiter);
}

const KEEP = ["SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP", "TMPDIR", "LANG", "ROOT_DECOY_TEST_ID", "TEST_HOST_TMPDIR"];

function makeWorld() {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "spawn-3380-")));
  const agents = path.join(tmp, "agents");
  const proj = path.join(tmp, "proj");
  const linked = path.join(tmp, "proj-linked");
  fs.mkdirSync(agents);
  for (const d of ["bin", "hooks"]) fs.cpSync(path.join(SOURCE, d), path.join(agents, d), { recursive: true });
  gitInit(agents);
  gitInit(proj);
  sh("git", ["-C", proj, "remote", "add", "origin", "https://github.com/owner/repo.git"]);
  sh("git", ["-C", proj, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "init"]);
  sh("git", ["-C", proj, "worktree", "add", "-q", "-b", "side", linked]);
  const claude = buildClaude(path.join(tmp, "stub-bin"));
  const PATH_VALUE = safePath();
  let n = 0;

  // fresh({env, trust}) -> one case: `env` is the text of the checkout's .env (null: no file),
  // `trust` the folders recorded as trusted (default: the target repo).
  function fresh(o = {}) {
    const root = path.join(tmp, `case${++n}`);
    const c = { root, home: path.join(root, "home"), state: path.join(root, "state"), stub: path.join(root, "stub") };
    c.config = path.join(c.home, ".claude");
    for (const d of [path.join(c.config, "sessions"), c.state, path.join(root, "plans"), path.join(root, "transcripts"), c.stub]) fs.mkdirSync(d, { recursive: true });
    process.env.WORKFLOW_STATE_DIR = c.state;
    process.env.WORKFLOW_PLANS_DIR = path.join(root, "plans");
    const envFile = path.join(agents, ".env");
    fs.rmSync(envFile, { recursive: true, force: true });
    if (o.env !== null) fs.writeFileSync(envFile, o.env === undefined ? "MAX_SESSIONS_PER_HOST=99\n" : o.env);

    c.env = { PATH: PATH_VALUE, HOME: c.home, USERPROFILE: c.home, WORKFLOW_STATE_DIR: c.state, WORKFLOW_PLANS_DIR: process.env.WORKFLOW_PLANS_DIR,
      CLAUDE_TRANSCRIPT_BASE_DIR: path.join(root, "transcripts"), CLAUDE_BIN: claude, SPAWN_STUB_DIR: c.stub };
    for (const [k, v] of Object.entries(process.env)) if (KEEP.includes(k.toUpperCase())) c.env[k] = v;

    c.trust = (folders, file = path.join(c.home, ".claude.json")) => {
      fs.writeFileSync(file, JSON.stringify({ projects: Object.fromEntries(folders.map((f) => [fwd(f), { hasTrustDialogAccepted: true }])) }));
    };
    c.trust(o.trust || [proj]);
    c.control = (v) => fs.writeFileSync(path.join(c.stub, "control.json"), JSON.stringify(v));
    c.calls = () => {
      const f = path.join(c.stub, "calls.jsonl");
      return fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
    };
    c.reservationFile = path.join(c.home, ".agents", "session-reservations", "reservations.json");
    c.reservations = () => (fs.existsSync(c.reservationFile) ? JSON.parse(fs.readFileSync(c.reservationFile, "utf8")).reservations : []);
    c.seedReservations = (list) => {
      fs.mkdirSync(path.dirname(c.reservationFile), { recursive: true });
      fs.writeFileSync(c.reservationFile, JSON.stringify({ version: 1, reservations: list }));
    };
    c.spawnDir = path.join(c.home, ".agents", "session-spawn");
    c.spawnFiles = () => (fs.existsSync(c.spawnDir) ? fs.readdirSync(c.spawnDir).sort() : []);
    // A live session of the list; its pid is this test's own.
    c.session = (sid, extra = {}, config = c.config) => {
      fs.mkdirSync(path.join(config, "sessions"), { recursive: true });
      const f = path.join(config, "sessions", `${sid}.json`);
      fs.writeFileSync(f, JSON.stringify(Object.assign({ sessionId: sid, name: "fixture", pid: process.pid, updatedAt: Date.now(), startedAt: Date.now(), kind: "bg", entrypoint: "cli" }, extra)));
      return () => fs.rmSync(f, { force: true });
    };
    c.backgroundRecord = (id, state, config = c.config) => {
      const d = path.join(config, "jobs", id);
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, "state.json"), JSON.stringify({ state }));
    };
    const prepare = (rel, r = {}) => {
      const file = path.join(agents, rel);
      assert.ok(fs.existsSync(file), `${rel} does not exist`);
      const env = Object.assign({}, c.env, r.env);
      for (const k of Object.keys(env)) if (env[k] === null) delete env[k];
      const wants = { SPAWN_TEST_TTY: r.tty ? "1" : "", SPAWN_TEST_CLOCK_MS: String(r.clockMs || ""), SPAWN_TEST_UPTIME_S: String(r.uptimeS || ""), SPAWN_TEST_THROW: r.spawnThrows || "",
        SPAWN_TEST_GONE: r.claudeGone ? "1" : "", SPAWN_TEST_DISK_FULL: r.diskFull ? "1" : "" };
      if (Object.values(wants).some(Boolean)) Object.assign(env, wants, { NODE_OPTIONS: `--require "${fwd(path.join(__dirname, "preload.js"))}"` });
      return [file, { cwd: r.cwd || proj, env, windowsHide: true }];
    };
    const parse = (code, out, err) => {
      const field = (k) => { const m = new RegExp(`^${k}=(.*?)\\r?$`, "m").exec(out); return m ? m[1] : null; };
      return { code, out, err, field, all: `${out}\n${err}` };
    };
    // run("bin/wf-spawn", args, {cwd, env, tty, clockMs, uptimeS, spawnThrows, claudeGone, diskFull, input}); an env value of null removes the variable.
    c.run = (rel, args = [], r = {}) => {
      const [file, opts] = prepare(rel, r);
      const p = spawnSync(process.execPath, [file, ...args], Object.assign(opts, { input: r.input || "", encoding: "utf8", timeout: 60000 }));
      return parse(p.status, p.stdout || "", p.stderr || "");
    };
    c.start = (rel, args = [], r = {}) => {
      const [file, opts] = prepare(rel, r);
      const p = spawn(process.execPath, [file, ...args], Object.assign(opts, { stdio: ["ignore", "pipe", "pipe"] }));
      let out = "";
      let err = "";
      p.stdout.on("data", (d) => { out += d; });
      p.stderr.on("data", (d) => { err += d; });
      const done = new Promise((resolve) => { p.on("close", (code) => resolve(parse(code, out, err))); });
      return { done, kill: () => p.kill() };
    };
    c.wf = (args, r) => c.run("bin/wf-spawn", args, r);
    // The terminal form, on what reads as the user's terminal.
    c.pm = (args, r) => c.run("bin/pm-spawn", args, Object.assign({ tty: true }, r));
    // The one started session's record; fails when claude was not called exactly once.
    c.only = () => { const l = c.calls(); assert.strictEqual(l.length, 1, `claude ran ${l.length} times, wanted 1`); return l[0]; };
    return c;
  }
  return { tmp, agents, proj, linked, claude, fresh, pathValue: PATH_VALUE, dispose: () => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) };
}

// opt(argv, ...names) -> the value after the first of names, in either `--k v` or `--k=v` form.
function opt(argv, ...names) {
  for (let i = 0; i < argv.length; i++) {
    if (names.includes(argv[i])) return argv[i + 1];
    const hit = names.find((k) => argv[i].startsWith(`${k}=`));
    if (hit) return argv[i].slice(hit.length + 1);
  }
  return undefined;
}

const promptOf = (call) => call.argv.find((a) => /^\/(wf|pm)-init\b/.test(a));

function assertStarted(r, what = "") {
  assert.strictEqual(r.code, 0, `${what} exit ${r.code}: ${r.all}`);
  assert.match(String(r.field("ATTACH_ID")), /^[0-9a-f]{8}$/, `${what}: ${r.out}`);
}

// A value that is missing, in the test or in the command, never passes as the text "null" or "undefined".
function assertReason(r) {
  const reason = r.field("REASON");
  assert.ok(reason !== null, `no REASON line: ${r.out}`);
  assert.match(reason, /^(?!(?:null|undefined)$)[a-z][a-z0-9-]*$/, `REASON holds no code: ${r.out}`);
  assert.ok(r.err.trim(), "stderr names neither the reason nor the way out");
  assert.doesNotMatch(r.err, /\b(?:null|undefined)\b/, "stderr shows a missing value");
}

// assertRefused(c, r, code): the exit code, a REASON line and a stderr text, with claude never called and
// the reservations as they were (`before`, default none).
function assertRefused(c, r, code, o = {}) {
  assert.strictEqual(r.code, code, `${o.what || ""} exit ${r.code}, wanted ${code}: ${r.all}`);
  assertReason(r);
  if (o.reason) assert.strictEqual(r.field("REASON"), o.reason, r.all);
  if (o.says) assert.match(r.err, o.says);
  assert.strictEqual(c.calls().length, o.calls || 0, "claude was called");
  assert.deepStrictEqual(c.reservations(), o.before || [], "the reservations changed");
}

const qcdRecord = (issue, extra = {}) => Object.assign({ id: `1.${crypto.randomBytes(4).toString("hex")}`, purpose: "qcd-fixer", issue, holder_session: P.uuid(9),
  reserved_at: new Date().toISOString(), expires_at: new Date(Date.now() + 3600e3).toISOString(), claimed_by: null }, extra);

module.exports = { IS_WIN, fwd, samePath, makeWorld, opt, promptOf, assertStarted, assertReason, assertRefused, qcdRecord, P };
