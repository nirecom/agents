"use strict";
// Fixture of tests/hooks/feature-3383-pm-requests.js (#3383 commit 5). No case markers.
// Every module under test is loaded from TREE, a temp copy of hooks/, bin/ and skills/ that has no install/ (so no
// scheduler script to reach) and whose bin/cron-jobs is an empty stub. In this process and in driver.js,
// quarantine.js records every start of cron-jobs and starts nothing.
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after } = require("node:test");
const { gitInit } = require("../../lib/harness");
const quarantine = require("./quarantine");
const { ghEnv } = require("../../bin/feature-2941-pm-state-cli/gh-env");
const P = require("../../lib/pm-state-fixture");

const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f3383-pm-")));
const TREE = path.join(TMP, "tree");
const REPOS = { home: path.join(TMP, "home-repo"), other: path.join(TMP, "other-repo"), local: path.join(TMP, "local-repo"), none: path.join(TMP, "no-repo") };
const MY_PC = "11111111-1111-4111-8111-111111111111";
const OTHER_PC = "22222222-2222-4222-8222-222222222222";
const DAY = 24 * 3600 * 1000;
const PINS = ["WORKFLOW_STATE_DIR", "WORKFLOW_PLANS_DIR", "AGENTS_STATE_DIR", "HOME", "USERPROFILE", "AGENTS_MAIN_ROOT", "CLAUDE_CONFIG_DIR",
  "CLAUDE_TRANSCRIPT_BASE_DIR", "CLAUDE_PROJECT_DIR", "GIT_CONFIG_GLOBAL"];
const KEYS = ["CLAUDE_CODE_SESSION_ID", "NODE_OPTIONS", "RUN_QCD_KPI", "RUN_AUDIT_TEST_DEBT", "CRON_JOBS_SCHEDULE", "CRON_JOBS_NODE", "CRON_JOBS_BASH"];
const saved = Object.fromEntries([...PINS, ...KEYS].map((k) => [k, process.env[k]]));
const cwd0 = process.cwd();

for (const k of KEYS) delete process.env[k];
for (const d of ["hooks", "bin", "skills"]) {
  fs.cpSync(path.join(P.ROOT, d), path.join(TREE, d), { recursive: true, dereference: true, filter: (s) => !/[\\/](node_modules|__pycache__)$/.test(s) });
}
fs.copyFileSync(path.join(P.ROOT, "package.json"), path.join(TREE, "package.json"));
fs.writeFileSync(path.join(TREE, "bin", "cron-jobs"), "#!/usr/bin/env node\n");

function remote(dir, url) {
  const r = cp.spawnSync("git", ["-C", dir, "remote", "add", "origin", url], { encoding: "utf8", timeout: 20000 });
  assert.strictEqual(r.status, 0, r.stderr);
}
for (const d of Object.values(REPOS)) fs.mkdirSync(d);
for (const d of [TREE, REPOS.home, REPOS.other, REPOS.local]) gitInit(d);
remote(TREE, "https://github.com/o/r.git");
remote(REPOS.home, "https://github.com/o/r.git");
remote(REPOS.other, "https://github.com/o/other.git");

const G = ghEnv("f3383-gh-");
const issue = { parent: null, labels: [] };
G.setMap(Object.fromEntries([["o/r", 100], ["o/other", 200]].flatMap(([r, n]) => Array.from({ length: 60 }, (_, i) => [`${r}#${n + i}`, issue]))));

const Q = quarantine.install(cp);
process.chdir(TMP);
after(() => {
  process.chdir(cwd0);
  G.restore();
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

// load(rel) -> the TREE module; a missing one throws inside the case that needs it.
const load = (rel) => require(path.join(TREE, rel));

let n = 0;
const newSid = () => P.uuid(0x33830000 + (++n));
const newId = () => `pm-req${String.fromCharCode(97 + Math.floor(n / 26) % 26)}${String.fromCharCode(97 + (++n) % 26)}${"a".repeat(5)}`;
const writeJson = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof v === "string" ? v : JSON.stringify(v)); };
const setKeys = (value) => fs.writeFileSync(path.join(TREE, ".env"), `RUN_QCD_KPI=${value}\nRUN_AUDIT_TEST_DEBT=${value}\n`);

// world() -> fresh state, plans, HOME and agents-state dirs, pinned in process.env; both keys on; PC identifier MY_PC.
function world() {
  const base = path.join(TMP, `w${++n}`);
  const d = (name) => { const p = path.join(base, name); fs.mkdirSync(p, { recursive: true }); return p; };
  const w = { base, state: d("state"), plans: d("plans"), home: d("home"), agentsState: d("agents-state") };
  Object.assign(process.env, {
    WORKFLOW_STATE_DIR: w.state, WORKFLOW_PLANS_DIR: w.plans, AGENTS_STATE_DIR: w.agentsState, HOME: w.home, USERPROFILE: w.home,
    AGENTS_MAIN_ROOT: TREE, CLAUDE_CONFIG_DIR: d("home/.claude"), CLAUDE_TRANSCRIPT_BASE_DIR: d("transcripts"),
    CLAUDE_PROJECT_DIR: REPOS.home, GIT_CONFIG_GLOBAL: path.join(w.home, ".gitconfig"),
  });
  w.pc = path.join(w.home, ".agents", "cron-jobs");
  w.requests = path.join(w.pc, "requests");
  w.uninstalled = path.join(w.pc, "uninstalled.json");
  w.log = path.join(w.agentsState, "logs", "cron-jobs.jsonl");
  const at = "2026-12-01T00:00:00.000Z";
  writeJson(path.join(w.state, "pm-id-migration.json"), { version: 1, local_done_at: at, notes_done_at: at, done_at: at });
  writeJson(path.join(w.pc, "pc-identifier.json"), { v: 1, id: MY_PC, created_at: at });
  setKeys("on");
  Q.reset();
  return w;
}

// files(w) -> [{name, pending, text, req}] of the requests dir by name; req is null for an unreadable file.
function files(w) {
  if (!fs.existsSync(w.requests)) return [];
  return fs.readdirSync(w.requests).sort().map((name) => {
    const text = fs.readFileSync(path.join(w.requests, name), "utf8");
    let req = null;
    try { req = JSON.parse(text); } catch { req = null; }
    return { name, pending: name.endsWith(".pending.json"), text, req };
  });
}
// putRequest(w, over, {pending, name}) -> the file path of a request written by hand.
function putRequest(w, over, o = {}) {
  const req = { v: 1, op: "init", repo: "o/r", pm_id: "pm-none", level: "pml1", at: new Date().toISOString(), attempts: 0, last_error: null, ...over };
  const file = path.join(w.requests, o.name || `${Date.parse(req.at)}-${String(++n).padStart(6, "0")}${o.pending ? ".pending" : ""}.json`);
  writeJson(file, req);
  return file;
}
const onlyRequest = (w) => {
  const all = files(w);
  assert.strictEqual(all.length, 1, `one request file, got ${JSON.stringify(all.map((f) => f.name))}`);
  return all[0];
};

// seed({repo, pml2, archived, issues}) -> {sid, id} of a PM in the pinned state dir; repo null leaves the field out.
function seed(o = {}) {
  const sid = newSid();
  const id = newId();
  const pm = P.pm({ id, name: `PM-req${++n}`, issues: o.issues || [101], archived_at: o.archived || null });
  if (o.repo !== null) pm.repo = o.repo || "o/r";
  if (o.pml2) pm.pml2 = { repos: [{ repo: o.pml2Repo || "o/r", at: o.pml2 }], all: null };
  P.seedPm(sid, pm);
  return { sid, id };
}
const endPm = (sid) => { const st = P.raw(sid); st.pm.archived_at = new Date().toISOString(); P.writeRaw(sid, st); };

// command(sid, name, args, {cwd, deps, now}) -> runPmWriter's result in this process.
function command(sid, name, args, o = {}) {
  const input = { session_id: sid, hook_event_name: "UserPromptSubmit", prompt: P.wrapped(name, args), cwd: o.cwd || REPOS.home };
  return load("hooks/pm-session/writer.js").runPmWriter(input, { now: () => o.now || Date.now(), ...o.deps }) || {};
}
const accepted = (r) => assert.ok(!r.block && typeof r.context === "string", `expected acceptance, got ${JSON.stringify(r)}`);
const refused = (r) => assert.ok(typeof r.block === "string" && r.block !== "", `expected a block, got ${JSON.stringify(r)}`);

// stopped(sid, name, args, at) — the same command in a child that exits 42 at the named point (driver.js).
function stopped(sid, name, args, at) {
  const req = { tree: TREE, sid, prompt: P.wrapped(name, args), cwd: REPOS.home, at };
  const r = cp.spawnSync(process.execPath, [path.join(__dirname, "driver.js"), JSON.stringify(req)], { cwd: TMP, env: process.env, encoding: "utf8", timeout: 60000 });
  assert.strictEqual(r.status, 42, `the command did not stop at "${at}": exit=${r.status} ${r.stdout.slice(0, 300)} ${r.stderr.slice(0, 600)}`);
}

module.exports = { P, Q, TMP, TREE, REPOS, MY_PC, OTHER_PC, DAY, load, newSid, newId, writeJson, setKeys, world, files, putRequest, onlyRequest, seed, endPm, command, accepted, refused, stopped };
