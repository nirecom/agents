"use strict";
// Fixture of tests/hooks/feature-3380-session-start-split.js. No case markers.
// Every world has its own state, plans, transcript and home directories; the repo is shared.
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { gitInit } = require("../../lib/harness");
const P = require("../../lib/pm-state-fixture");

const { ROOT, fwd } = P;
const FIRST = "hooks/session-start.js";
const LATER = "hooks/session-start-followup.js";
const PRELOAD = fwd(path.join(__dirname, "preload.js"));
const SPAWN_LOG = fwd(path.join(ROOT, "tests", "lib", "node-spawn-log.js"));
const BRANCH = "feature/f3380";
const ORIGIN = "https://github.com/o/r.git";
// A forge call that slips through ends at a closed loopback port, never on the network.
const NO_NETWORK = { HTTPS_PROXY: "http://127.0.0.1:9", HTTP_PROXY: "http://127.0.0.1:9", GH_TOKEN: "fixture" };

function git(dir, ...args) {
  const id = ["-c", "user.email=t@example.com", "-c", "user.name=fixture", "-c", "commit.gpgsign=false"];
  const done = cp.spawnSync("git", ["-C", dir, ...id, ...args], { encoding: "utf8" });
  assert.strictEqual(done.status, 0, `git ${args.join(" ")}: ${done.stderr}`);
  return done.stdout.trim();
}

function makeRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  gitInit(dir);
  git(dir, "symbolic-ref", "HEAD", `refs/heads/${BRANCH}`);
  git(dir, "commit", "-q", "--allow-empty", "-m", "init");
  git(dir, "remote", "add", "origin", ORIGIN);
  return fs.realpathSync.native(dir);
}

let seq = 0;
const newSid = () => P.uuid(0x33800000 + (++seq));

// world(tmp, repo) -> one isolated set of directories; the in-process state-io is pointed at it too.
function world(tmp, repo) {
  const base = path.join(tmp, `w${++seq}`);
  const d = (n) => { const p = path.join(base, n); fs.mkdirSync(p, { recursive: true }); return p; };
  const w = { base, repo, state: d("state"), plans: d("plans"), transcripts: d("transcripts"), home: d("home"), cfg: d("cfg") };
  fs.writeFileSync(path.join(w.cfg, ".env"), "PLAN_SYNC_REMOTE_URL=\n");
  const inherited = Object.entries(process.env).filter(([k]) => !/^(CLAUDE|GIT_|F3380|NODE_OPTIONS|TEST_NODE)/i.test(k));
  w.env = {
    ...Object.fromEntries(inherited), ...NO_NETWORK,
    HOME: w.home, USERPROFILE: w.home, XDG_CONFIG_HOME: d("xdg"), APPDATA: d("appdata"), LOCALAPPDATA: d("localappdata"),
    GIT_CONFIG_GLOBAL: path.join(w.home, ".gitconfig"), GH_CONFIG_DIR: d("gh"), CLAUDE_CONFIG_DIR: d("home/.claude"),
    WORKFLOW_STATE_DIR: w.state, WORKFLOW_PLANS_DIR: w.plans, AGENTS_STATE_DIR: d("agents-state"),
    CLAUDE_TRANSCRIPT_BASE_DIR: w.transcripts, CLAUDE_PROJECT_DIR: repo, AGENTS_MAIN_ROOT: w.cfg, PLAN_SYNC_REMOTE_URL: "",
    PM_INSTRUCTIONS_MD_PATH: path.join(ROOT, "skills", "_shared", "pm-supervisor-duties.md"),
    NODE_OPTIONS: `--require ${PRELOAD} --require ${SPAWN_LOG}`,
  };
  for (const k of ["WORKFLOW_STATE_DIR", "WORKFLOW_PLANS_DIR", "CLAUDE_TRANSCRIPT_BASE_DIR"]) process.env[k] = w.env[k];
  return w;
}

const context = (w) => ({ cwd: fwd(w.repo), git_branch: BRANCH });
const statePath = (w, sid) => path.join(w.state, `${sid}.json`);
const hasState = (w, sid) => fs.existsSync(statePath(w, sid));
const raw = (w, sid) => JSON.parse(fs.readFileSync(statePath(w, sid), "utf8"));
const control = (w, sid, name) => {
  const dir = path.join(w.state, `${sid}.control`);
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, name);
};
const transcript = (w, sid) => {
  const dir = path.join(w.transcripts, fwd(w.repo).replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${sid}.jsonl`);
};

// upstream(w) -> a session with recorded progress, a supervisor record and an announce line.
function upstream(w) {
  const sid = newSid();
  P.seedState(sid, { ctx: context(w), wfInit: "complete" });
  P.io().markStep(sid, "research", "complete");
  fs.writeFileSync(control(w, sid, "supervisor-state.json"),
    JSON.stringify(P.load("hooks/lib/supervisor-state-schema.js").createEmptyState(sid)));
  const stdout = JSON.stringify({ additionalContext: `Current workflow session_id: ${sid}\nState file: ${fwd(statePath(w, sid))}` });
  fs.writeFileSync(transcript(w, sid), `${JSON.stringify({
    type: "attachment",
    attachment: { type: "hook_success", hookEvent: "SessionStart", stdout, exitCode: 0, command: "node session-start.js" },
  })}\n`);
  return sid;
}

// descendant(w, up) -> a session with no state file whose transcript proves it was forked from <up>.
function descendant(w, up) {
  const sid = newSid();
  fs.writeFileSync(transcript(w, sid), `${JSON.stringify({
    type: "user", uuid: `u1-${sid}`, sessionId: sid, forkedFrom: { sessionId: up, messageUuid: "m1" },
  })}\n`);
  return sid;
}

// pmSession(w) -> a PM session with a state file and a waiting duties continuation.
function pmSession(w) {
  const sid = newSid();
  P.seedPm(sid, P.pm({ issues: [3380], id: "pm-fixture3380" }), { ctx: context(w) });
  fs.writeFileSync(control(w, sid, "pm-duties-continuation.json"), JSON.stringify({
    v: 1, id: "old", made_at: new Date().toISOString(), delivered: {}, chunks: ["waiting-chunk"],
  }));
  return sid;
}

// LOCKS[name](w, sid) takes that lock the way a live holder in another process does; returns its path.
const LOCKS = {
  state: (w, sid) => {
    const p = `${statePath(w, sid)}.lock`;
    fs.writeFileSync(p, JSON.stringify({ pid: process.pid, host: require("node:os").hostname(), at: new Date().toISOString(), token: "held" }));
    return p;
  },
  supervisor: (w, sid) => lockDir(control(w, sid, "supervisor-state.json")),
  reinject: (w, sid) => {
    const p = `${control(w, sid, "conv-lang-reinject.json")}.lock`;
    fs.writeFileSync(p, `${process.pid}.heldbytest`);
    return p;
  },
  continuation: (w, sid) => lockDir(control(w, sid, "pm-duties-continuation.json")),
};
function lockDir(file) {
  fs.mkdirSync(`${file}.lock`);
  fs.writeFileSync(path.join(`${file}.lock`, "owner"), "held");
  return `${file}.lock`;
}

function result(rel, status, stdout, stderr, ms) {
  assert.strictEqual(status, 0, `${rel} exit=${status}: ${stderr.slice(0, 600)}`);
  const out = JSON.parse(stdout).hookSpecificOutput;
  assert.strictEqual(out.hookEventName, "SessionStart");
  const ctx = String(out.additionalContext || "");
  return { ctx, lines: ctx.split("\n"), err: stderr, ms };
}

function launch(w, rel, sid, source, o) {
  const input = JSON.stringify({
    hook_event_name: "SessionStart", session_id: sid, source, cwd: (o && o.cwd) || w.repo, transcript_path: fwd(transcript(w, sid)),
  });
  const cwd = (o && o.cwd) || w.repo;
  return { args: [path.join(ROOT, rel)], input, opts: { cwd, env: { ...w.env, CLAUDE_PROJECT_DIR: cwd, ...(o && o.env) } } };
}

function run(w, rel, sid, source, o) {
  const l = launch(w, rel, sid, source, o);
  const t0 = process.hrtime.bigint();
  const done = cp.spawnSync(process.execPath, l.args, { ...l.opts, input: l.input, encoding: "utf8", timeout: 30000 });
  return result(rel, done.status, done.stdout, done.stderr, Number(process.hrtime.bigint() - t0) / 1e6);
}

// started: every start() promise; the cleanup waits for them, since a failed case leaves its other hook running.
const started = [];
function start(w, rel, sid, source, o) {
  const l = launch(w, rel, sid, source, o);
  const t0 = process.hrtime.bigint();
  const ended = new Promise((resolve, reject) => {
    const child = cp.spawn(process.execPath, l.args, l.opts);
    let out = "";
    let err = "";
    child.stdout.on("data", (b) => { out += b; });
    child.stderr.on("data", (b) => { err += b; });
    child.on("error", reject);
    child.on("close", (status) => {
      try { resolve(result(rel, status, out, err, Number(process.hrtime.bigint() - t0) / 1e6)); } catch (e) { reject(e); }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(l.input);
  });
  started.push(ended);
  return ended;
}

module.exports = {
  P, ROOT, FIRST, LATER, BRANCH, ORIGIN, LOCKS, fwd, git, makeRepo, newSid, world, context, statePath, hasState, raw,
  control, transcript, upstream, descendant, pmSession, run, start, started,
};
