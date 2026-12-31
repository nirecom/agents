"use strict";
// Shared parts of the skill driver tests (#3331); nothing here belongs to one driver. No case markers.
// makeWorld() isolates the process; the state root and the plans dir hold a space and an apostrophe.
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { isolate, gitInit } = require("../../lib/harness");
const { makeStubGh } = require("../../lib/gh-scripted-stub");
const { makeGitShim, MESSAGE: GIT_FAILURE } = require("./git-shim");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const WIN = process.platform === "win32";
const fwd = (p) => String(p).replace(/\\/g, "/");
// samePath-comparable form: forward slashes, drive form, no trailing slash, one case on Windows.
function norm(p) {
  const f = fwd(p).replace(/\/+$/, "");
  return WIN ? f.replace(/^\/([a-zA-Z])\//, "$1:/").toLowerCase() : f;
}
const shQuote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

// isStandalone(command): one simple command. Quoted text is read left to right, so it may hold $( and ` after
// an escaped apostrophe; inside "..", where bash still expands them, they count as outside quotes.
const QUOTED = /\$\$|\$'(?:[^'\\]|\\.)*'|'[^']*'|\\.|"((?:[^"\\]|\\.)*)"/g;
function isStandalone(command) {
  const bare = command.replace(QUOTED, (_, dq) => (dq && /`|\$\(/.test(dq.replace(/\\./g, "")) ? "`" : ""));
  return !/[;&|<>`'"\n]|\$\(/.test(bare);
}

// parse(stdout) -> {lines, kv, cmds, runs, steps}. kv: first value per key without enclosing '..';
// cmds: [{kind: "RUN"|"RUN_CONTINUE", command}] in printed order; steps: the STEP texts in order.
function parse(stdout) {
  const lines = String(stdout || "").replace(/\r/g, "").split("\n").filter(Boolean);
  const o = { lines, kv: {}, cmds: [], steps: [] };
  for (const line of lines) {
    const m = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (!m) continue;
    if (m[1] === "RUN" || m[1] === "RUN_CONTINUE") o.cmds.push({ kind: m[1], command: m[2] });
    else if (m[1] === "STEP") o.steps.push(m[2].replace(/^\d+ /, ""));
    else if (!(m[1] in o.kv)) o.kv[m[1]] = m[2].replace(/^'(.*)'$/, "$1");
  }
  o.runs = o.cmds.map((c) => c.command);
  return o;
}

// overlay(dir, stubs) -> dir holding this checkout with {repo-relative path: text} replaced. The directory
// of a stub is copied whole, so a driver beside it runs from the copy; the rest is linked.
function overlay(dir, stubs) {
  const rels = Object.keys(stubs);
  const build = (rel) => {
    const src = path.join(ROOT, rel);
    const dst = path.join(dir, rel);
    if (rels.some((s) => path.posix.dirname(s) === rel)) return fs.cpSync(src, dst, { recursive: true });
    fs.mkdirSync(dst, { recursive: true });
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (child === ".git" || child === "tests") continue;
      if (rels.some((s) => s.startsWith(`${child}/`))) build(child);
      else if (e.isDirectory()) fs.symlinkSync(path.join(ROOT, child), path.join(dir, child), "junction");
      else if (e.isFile()) fs.copyFileSync(path.join(ROOT, child), path.join(dir, child));
    }
    return undefined;
  };
  build("");
  for (const [rel, text] of Object.entries(stubs)) fs.writeFileSync(path.join(dir, rel), text, { mode: 0o755 });
  return dir;
}

function makeWorld() {
  const restore = isolate();
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f3331drv-")));
  const at = (...parts) => {
    const p = path.join(tmp, ...parts);
    fs.mkdirSync(p, { recursive: true });
    return p;
  };
  const stateDir = at("it's local", "state root");
  const plansDir = at("it's local", "plans dir");
  process.env.WORKFLOW_STATE_DIR = stateDir;
  process.env.WORKFLOW_PLANS_DIR = plansDir;
  process.env.CLAUDE_TRANSCRIPT_BASE_DIR = at("transcripts");
  const neutral = at("neutral cwd");
  const gh = makeStubGh(at("gh"), { fallback: { stderr: "fixture gh failure", exit: 1 } });
  const gitEnv = makeGitShim(at("git"));
  const home = at("home");
  let seq = 0;

  // childEnv(o): o.root is the tree the driver runs from, o.gitFail a regex of git calls that fail,
  // o.env the last word (null removes a name). Every gh call answers from gh.setSpec(), by default a failure.
  function childEnv(o = {}) {
    const env = Object.assign({}, process.env, gh.env, {
      HOME: home, USERPROFILE: home, AGENTS_MAIN_ROOT: fwd(o.root || ROOT),
    });
    delete env.CLAUDE_PROJECT_DIR;
    if (o.gitFail) Object.assign(env, gitEnv(o.gitFail, env));
    for (const [k, v] of Object.entries(o.env || {})) {
      if (v === null) delete env[k];
      else env[k] = v;
    }
    return env;
  }
  function spawn(cmd, args, o = {}) {
    const r = spawnSync(cmd, args, { cwd: o.cwd || neutral, env: childEnv(o), encoding: "utf8", timeout: 60000 });
    const res = Object.assign(parse(r.stdout), { code: r.status, out: String(r.stdout || ""), err: `${r.stderr || ""}${r.error || ""}` });
    res.show = `exit ${res.code}\n${res.out}${res.err.slice(0, 800)}`;
    return res;
  }

  // driver(rel, {stubs}) -> run(args, {cwd, env, gitFail}); run.root is the tree the driver runs from.
  function driver(rel, o = {}) {
    const root = o.stubs ? overlay(path.join(tmp, "tree"), o.stubs) : ROOT;
    const file = path.join(root, rel);
    const run = (args, ro = {}) => {
      assert.ok(fs.existsSync(file), `driver not implemented: ${rel}`);
      return spawn(process.execPath, [file, ...args], Object.assign({ root }, ro));
    };
    return Object.assign(run, { root, rel });
  }

  // script(name) -> a bash stub for driver()'s stubs: text, set({stdout, stderr, exit}), calls() -> [argv].
  function script(name) {
    const dir = fwd(at("scripts", name));
    const set = (a) => {
      for (const k of ["stdout", "stderr"]) fs.writeFileSync(`${dir}/${k}`, a[k] || "");
      fs.writeFileSync(`${dir}/exit`, String(a.exit || 0));
      fs.rmSync(`${dir}/calls`, { force: true });
    };
    set({});
    const calls = () => (fs.existsSync(`${dir}/calls`) ? fs.readFileSync(`${dir}/calls`, "utf8") : "")
      .split("\x01\0").slice(0, -1).map((c) => c.split("\0").slice(0, -1));
    const text = ["#!/usr/bin/env bash", `d=${shQuote(dir)}`, "[ $# -eq 0 ] || printf '%s\\0' \"$@\" >> \"$d/calls\"",
      "printf '\\001\\0' >> \"$d/calls\"", "cat \"$d/stdout\"", "cat \"$d/stderr\" >&2", "exit \"$(cat \"$d/exit\")\"", ""].join("\n");
    return { text, set, calls };
  }

  // argvOf(commands, root) -> one argv per printed command, split by bash, so the quoting stays free.
  // A command that is more than one simple command is refused before bash sees it.
  function argvOf(commands, root) {
    if (commands.length === 0) return [];
    for (const c of commands) assert.ok(isStandalone(c), `not one standalone command: ${c}`);
    const file = path.join(tmp, "argv.sh");
    fs.writeFileSync(file, commands.map((c) => `printf '%s\\0' ${c}\nprintf '\\001\\0'\n`).join(""));
    const r = spawn("bash", [fwd(file)], { root });
    assert.strictEqual(r.code, 0, r.show);
    return r.out.split("\x01\0").slice(0, -1).map((c) => c.split("\0").slice(0, -1));
  }
  // runPrinted(command, o): runs one printed command in bash, against the stub gh.
  function runPrinted(command, o) {
    const file = path.join(tmp, "printed.sh");
    fs.writeFileSync(file, `${command}\n`);
    return spawn("bash", [fwd(file)], o);
  }

  const io = require(path.join(ROOT, "hooks", "workflow-state", "state-io"));
  const APPROVAL = require(path.join(ROOT, "hooks", "workflow-state", "completion-approval"));
  const { rowFor } = require(path.join(ROOT, "hooks", "workflow-state", "plan-step-table"));
  // session(step) -> a new session id whose current workflow step is `step`. Every earlier step is
  // complete, a plan step with a fixture plan file and the approval of that file.
  function session(step) {
    const sid = `sid-3331-${++seq}`;
    assert.ok(io.VALID_STEPS.includes(step), `unknown step ${step}`);
    const state = io.createInitialState(sid, { cwd: neutral });
    const stamp = { at: state.created_at, provenance: "observed", origin: "test-fixture" };
    for (const n of io.VALID_STEPS.slice(0, io.VALID_STEPS.indexOf(step))) {
      if (APPROVAL.isApprovalGatedStep(n)) {
        fs.writeFileSync(path.join(plansDir, `${sid}-${rowFor(n).suffix}.md`),`# Fixture ${n}\n`);
        state.events.push({ kind: "plan_approval", step: n, source: "confirm-sentinel", reason: "fixture", artifact_sha256: APPROVAL.computeArtifactSha(sid, n), artifact_session_id: sid, artifact_hash_status: "recorded", ...stamp });
      }
      state.events.push({ kind: "step_status", step: n, status: "complete", ...stamp });
    }
    state.events.forEach((e, i) => { e.seq = i + 1; });
    io.writeState(sid, state);
    return sid;
  }
  const workflowSteps = (sid) => JSON.stringify(io.readState(sid).steps);
  const controlDir = (sid) => path.join(stateDir, `${sid}.control`);
  // breakControl(sid): truncates every file the session keeps in its control directory.
  function breakControl(sid) {
    const files = fs.readdirSync(controlDir(sid)).map((n) => path.join(controlDir(sid), n)).filter((f) => fs.statSync(f).isFile());
    assert.ok(files.length > 0, "the driver kept no state in the control directory");
    for (const f of files) fs.writeFileSync(f, "{\"broken\": ");
  }

  // git(dir, ...args): the real git on a fixture repo. repo(name): a new repo with one commit.
  function git(dir, ...args) {
    const r = spawnSync("git", ["-C", dir, "-c", "user.name=fixture", "-c", "user.email=fixture@example.com", ...args], { encoding: "utf8", timeout: 30000 });
    assert.strictEqual(r.status, 0, `git ${args.join(" ")}: ${r.stderr || r.error}`);
    return r.stdout;
  }
  function repo(name) {
    const dir = at("repos", String(++seq), name);
    gitInit(dir);
    git(dir, "commit", "-q", "--allow-empty", "-m", "fixture");
    return dir;
  }

  function cleanup() {
    delete process.env.CLAUDE_TRANSCRIPT_BASE_DIR;
    restore();
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
  }
  return { tmp, stateDir, plansDir, neutral, gh, spawn, driver, script, argvOf, runPrinted, session, workflowSteps, controlDir, breakControl, git, repo, cleanup };
}

// assertAction(r, action): exit 0 and that ACTION. assertHalt: also a reason and no command to run.
function assertAction(r, action) {
  assert.strictEqual(r.code, 0, r.show);
  assert.strictEqual(r.kv.ACTION, action, r.show);
}
function assertHalt(r, action) {
  assertAction(r, action);
  assert.ok(r.kv.REASON, `no REASON\n${r.show}`);
  assert.deepStrictEqual(r.cmds, [], r.show);
}
// assertNoGo(r): exit 0, stop or blocked, a reason and nothing to run.
function assertNoGo(r) {
  assert.ok(["stop", "blocked"].includes(r.kv.ACTION), r.show);
  assertHalt(r, r.kv.ACTION);
}
// assertAsk(r, source): ask_user whose ASK_ID is the metadata.source, with its texts percent-encoded.
function assertAsk(r, source) {
  assertAction(r, "ask_user");
  assert.strictEqual(r.kv.ASK_ID, source, r.show);
  for (const k of ["QUESTION", "OPTIONS_DISPLAY"]) {
    assert.ok(r.kv[k] && !/[\s|]/.test(r.kv[k]), `${k}: ${r.kv[k]}`);
    assert.ok(decodeURIComponent(r.kv[k]).length > 0);
  }
}
// assertUsage(run, good, extra): exit 2, nothing on stdout and a message on stderr for the argument errors
// every driver shares (derived from `good`, a valid argv with --at and --session) and for each argv in extra.
function assertUsage(run, good, extra = []) {
  const swap = (flag, value) => good.map((a, i) => (good[i - 1] === flag ? value : a));
  const bad = [[], ["--bogus"], [...good, "--bogus"], [...good, "stray"], [...good, "--input"], [...good, "--at", "x"],
    swap("--at", "bogus"), swap("--session", "../x"), swap("--session", "$(x)"), ...extra];
  for (const args of bad) {
    const r = run(args);
    assert.strictEqual(r.code, 2, `${JSON.stringify(args)}\n${r.show}`);
    assert.strictEqual(r.out, "", JSON.stringify(args));
    assert.ok(r.err.trim(), `no message for ${JSON.stringify(args)}`);
  }
}

module.exports = { ROOT, WIN, GIT_FAILURE, fwd, norm, parse, makeWorld, assertAction, assertHalt, assertNoGo, assertAsk, assertUsage };
