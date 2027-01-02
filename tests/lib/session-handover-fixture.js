"use strict";
// Shared world of the #3334 handover tests (tests/{hooks,bin}/feature-3334-*.js). Not a test on its own; no case markers.
// Requiring it pins every state directory into one temp dir and takes `claude` off PATH, so nothing here can reach a
// real session, a real ticket or a real `claude`. Tickets and control files are written raw: a case must not depend on
// the writer under test for its own starting point.

const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { isolate, gitInit } = require("./harness");
const P = require("./pm-state-fixture");

const TMP = P.fwd(fs.mkdtempSync(path.join(os.tmpdir(), "handover-")));
const restoreIsolation = isolate();
const under = (...p) => { const d = P.fwd(path.join(TMP, ...p)); fs.mkdirSync(d, { recursive: true }); return d; };
const HOME = under("home");
const CFG = under("home", ".claude");
const AGENTS_STATE = under("home", ".agents");
const REPO = under("repo");
const hasClaude = (dir) => ["claude", "claude.exe", "claude.cmd", "claude.ps1"].some((n) => fs.existsSync(path.join(dir, n)));
const PATH_KEY = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") || "PATH";
const PINS = {
  HOME, USERPROFILE: HOME, CLAUDE_CONFIG_DIR: CFG, AGENTS_STATE_DIR: AGENTS_STATE, AGENTS_MAIN_ROOT: P.fwd(P.ROOT),
  CLAUDE_TRANSCRIPT_BASE_DIR: under("transcripts"), CLAUDE_PROJECT_DIR: REPO,
  [PATH_KEY]: process.env[PATH_KEY].split(path.delimiter).filter((d) => d && !hasClaude(d)).join(path.delimiter),
};
const saved = Object.fromEntries(Object.keys(PINS).map((k) => [k, process.env[k]]));
Object.assign(process.env, PINS);
gitInit(REPO);
git(REPO, "commit", "-q", "--allow-empty", "-m", "base");

function git(dir, ...args) {
  assert.ok(dir, "git needs a directory");
  const r = spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

function cleanup() {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  restoreIsolation();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

const SEC = 1000;
const MIN = 60 * SEC;
const DAY = 24 * 60 * MIN;
const T0 = Date.now();
const iso = (ms) => new Date(ms).toISOString();
let count = 0;
const nextSid = () => P.uuid(0xb0000000 + (count += 1));

// --- tickets ---
const TICKETS = P.fwd(path.join(AGENTS_STATE, "session-handover"));
const ticketFile = (id) => path.join(TICKETS, `${id}.json`);
const markerFile = (id) => path.join(TICKETS, `${id}.open`);
const getTicket = (id) => JSON.parse(fs.readFileSync(ticketFile(id), "utf8"));
const isOpen = (id) => fs.existsSync(markerFile(id));
const ticketIds = () => (fs.existsSync(TICKETS) ? fs.readdirSync(TICKETS).filter((f) => /^[0-9a-f-]{36}\.json$/.test(f)).map((f) => f.slice(0, 36)) : []);

// putTicket(over, { issuedAt, open, dir }) -> the ticket written. One level of `over` is merged into the nested objects.
function putTicket(over = {}, o = {}) {
  const id = over.ticket_id || crypto.randomUUID();
  const at = o.issuedAt === undefined ? T0 : o.issuedAt;
  const base = {
    schema: 1, ticket_id: id, signal: "compactions", session_type: "workflow", status: "issued", stage: "issued",
    upstream: { sid: nextSid(), launch_id: null, attach_id: "a0a0a0a0", cwd: REPO, checkout: REPO, next_step: "docs" },
    downstream: { sid: null, attach_id: null, name: null, next_step: null },
    deadlines: { ready: iso(at + 180 * SEC), stopped: iso(at + 210 * SEC), established: iso(at + 300 * SEC) },
    hook_pid: null, runner_pid: null, stop: { requested_at: null, confirmed_at: null },
    restore: { wip: {}, pm: null }, restart: { count: 0, last_at: null, done_at: null, copies: [] },
    post: {}, reason: null, settled_at: null,
  };
  for (const [k, v] of Object.entries(over)) {
    base[k] = v && typeof v === "object" && !Array.isArray(v) && base[k] ? Object.assign({}, base[k], v) : v;
  }
  const dir = o.dir || TICKETS;
  fs.mkdirSync(dir, { recursive: true });
  if (o.open !== false) fs.writeFileSync(path.join(dir, `${id}.open`), "");
  fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(base));
  return base;
}
const clearTickets = () => fs.rmSync(TICKETS, { recursive: true, force: true });

// --- the control file ---
const controlFile = (sid, name = "handover.json") => path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.control`, name);
const getControl = (sid, name) => (fs.existsSync(controlFile(sid, name)) ? JSON.parse(fs.readFileSync(controlFile(sid, name), "utf8")) : {});
function putControl(sid, value, name) {
  fs.mkdirSync(path.dirname(controlFile(sid, name)), { recursive: true });
  fs.writeFileSync(controlFile(sid, name), JSON.stringify(value));
}

// --- what Claude Code and the launcher leave behind ---
const deadPid = () => spawnSync(process.execPath, ["-e", "0"]).pid;
const putJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const sessionFile = (sid) => path.join(CFG, "sessions", `${sid}.json`);
function putSession(sid, o = {}) {
  putJson(sessionFile(sid), Object.assign({ sessionId: sid, pid: process.pid, name: `n-${sid.slice(0, 8)}`, kind: "bg", status: "idle", entrypoint: "cli", cwd: REPO, startedAt: T0 - MIN, updatedAt: T0 }, o));
  return sid;
}
const dropSessions = () => fs.rmSync(path.join(CFG, "sessions"), { recursive: true, force: true });
const putJob = (attachId, state, ...sids) => putJson(path.join(CFG, "jobs", attachId, "state.json"), { state, sessionId: sids[0], resumeSessionId: sids[1] || sids[0] });
const spawnFile = (launchId, ext, home = HOME) => path.join(home, ".agents", "session-spawn", `${launchId}${ext}`);
function putLaunch(launchId, attachId, env = {}, home = HOME) {
  putJson(spawnFile(launchId, ".settings.json", home), { env });
  fs.writeFileSync(spawnFile(launchId, ".id", home), `${attachId}\n`);
  return launchId;
}
// launched(sid, o) -> a live background session with its job and launch records; the sid does not share the 8 digits.
// o.home: the home directory of the process under test, when it is not HOME.
function launched(sid, o = {}) {
  const attachId = o.attachId || crypto.randomBytes(4).toString("hex");
  const launchId = putLaunch(o.launchId || crypto.randomUUID(), attachId, o.env, o.home);
  putSession(sid, { status: o.status || "idle" });
  putJob(attachId, o.job || "running", sid);
  return { sid, attachId, launchId };
}
// background(sid, o) -> sid, launched: only such a session can be offered a handover.
const background = (sid, o) => launched(sid, o).sid;

// --- workflow sessions ---
const { VALID_STEPS } = require(path.join(P.ROOT, "hooks", "workflow-state", "state-io"));
const { buildSessionState } = require("./session-state-fixture");
// The compaction count that is due when nothing is configured. Its value is pinned in feature-3334-handover-signal.js.
const DUE = P.load("hooks/lib/session-handover/signal.js").parseThreshold("").value;
// workflowAt(step, o) -> sid of a workflow session whose steps before `step` are settled; "none-left" settles all.
function workflowAt(step, o = {}) {
  const sid = o.sid || nextSid();
  const io = P.io();
  const end = step === "none-left" ? VALID_STEPS.length : VALID_STEPS.indexOf(step);
  assert.ok(end >= 0, `unknown step ${step}`);
  const status = (s) => ((o.skipped || []).includes(s) ? "skipped" : "complete");
  const state = buildSessionState({ sid, base: "pending", cwd: o.cwd || REPO, worktree: o.worktree, steps: Object.fromEntries(VALID_STEPS.slice(0, end).map((s) => [s, status(s)])) });
  // Recent stamps: SessionStart sweeps states as old as the builder's fixed date.
  P.writeRaw(sid, JSON.parse(JSON.stringify(state).replace(/2026-04-11T10/g, iso(T0 - 60 * MIN).slice(0, 13))));
  io.writeState(sid, io.readState(sid));
  return sid;
}
const GLOSSARY_STEPS = ["write_tests", "review_tests", "review_security", "docs", "review_docs"];
// mark(sid, step, status) settles one step through the real writer, with the glossary record its boundary asks for.
function mark(sid, step, status = "complete") {
  if (status === "complete" && GLOSSARY_STEPS.includes(step)) node("bin/check-glossary-drift", ["--session", sid, "--step", step, "--record"]);
  // The glossary boundary reads the staged set of the cwd; it must be the repo the record above was made in.
  const cwd = process.cwd();
  process.chdir(REPO);
  try { P.io().markStep(sid, step, status); } finally { process.chdir(cwd); }
}

// --- processes ---
// node(rel, args, { input, env, cwd }) -> { code, out, err, json }
function node(rel, args = [], o = {}) {
  const env = Object.assign({}, process.env, o.env);
  for (const k of Object.keys(env)) if (env[k] === null) delete env[k];
  const r = spawnSync(process.execPath, [path.join(P.ROOT, rel), ...args], { cwd: o.cwd || REPO, env, encoding: "utf8", timeout: 60000, input: o.input === undefined ? "" : typeof o.input === "string" ? o.input : JSON.stringify(o.input) });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* not a JSON answer */ }
  return { code: r.status, out: r.stdout, err: r.stderr, json };
}
const cli = (...args) => node("bin/session-handover", args);
// nextStep(sid, cwd) -> the KEY=value answer of bin/workflow/next-step
function nextStep(sid, ...args) {
  const r = node("bin/workflow/next-step", ["--session", sid, ...args]);
  const field = (k) => { const m = new RegExp(`^${k}=(.*)$`, "m").exec(r.out); return m ? m[1].trim().replace(/^['"]|['"]$/g, "") : null; };
  return Object.assign(r, { action: field("ACTION"), reason: field("REASON"), skill: field("NEXT_SKILL"), step: field("CURRENT_STEP") });
}

module.exports = {
  P, load: P.load, TMP, HOME, CFG, REPO, TICKETS, SEC, MIN, DAY, T0, iso, git, under, cleanup, nextSid,
  putTicket, getTicket, isOpen, ticketIds, ticketFile, markerFile, clearTickets, getControl, putControl,
  deadPid, putSession, dropSessions, sessionFile, putJob, putLaunch, launched, background, spawnFile, putJson, DUE, VALID_STEPS, workflowAt, mark, node, cli, nextStep,
};
