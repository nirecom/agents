"use strict";
// Test-only scaffolding for the #2508 vscode-cc-repair tests (tests/bin/feature-2508-*.js):
// a fixture home, extension root and session-store root per case, a CLI runner that always
// passes the three isolation overrides (--extensions-dir, --claude-projects-dir via the
// caller, HOME/USERPROFILE), session-file writers, and stamp readers. Holds no cases.
// The stamp is driven only through the CLI: the first incremental run writes it and the
// cases edit its values in place, so no test guesses the root key spelling.

const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const REPO = path.resolve(__dirname, "..", "..");
const CLI = path.join(REPO, "bin", "vscode-cc-repair", "index.js");
const EXT_DIR = "anthropic.claude-code-1.0.0";
const BODY_TRUTHY = "function f({includeWorktrees:i}){return i}var o={sessionListOptions(){return{includeWorktrees:!0}}};module.exports={f,o};";
const BODY_FALSY = "function f({includeWorktrees:i}){return i}var o={sessionListOptions(){return{includeWorktrees:!1}}};module.exports={f,o};";
const BODY_TWO_FALSY ="var a={includeWorktrees:!1},b={includeWorktrees:!1};module.exports={a,b};";
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

let seq = 0;
const BASE = fs.mkdtempSync(path.join(os.tmpdir(), "f2508-repair-"));
const NEUTRAL = path.join(BASE, "cwd");
fs.mkdirSync(NEUTRAL);

// mkEnv(tag, body) -> {dir, home, ext, projects, cfg}; body defaults to an already-patched bundle.
function mkEnv(tag, body) {
  seq += 1;
  const dir = path.join(BASE, `${seq}-${tag}`);
  const env = { dir, home: path.join(dir, "home"), ext: path.join(dir, "ext"), projects: path.join(dir, "projects"), cfg: path.join(dir, "cfg") };
  for (const d of [env.home, env.projects, env.cfg, path.join(env.ext, EXT_DIR)]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(env.ext, EXT_DIR, "extension.js"), body || BODY_TRUTHY);
  fs.writeFileSync(path.join(env.cfg, ".env"), "");
  return env;
}

// run(env, args, extra, nodeArgs) -> {code, out, err, t0, t1}; extra env vars set (string) or
// removed (undefined); nodeArgs go before the CLI path (e.g. ["--require", preload]).
function run(env, args, extra, nodeArgs) {
  const e = Object.assign({}, process.env, { HOME: env.home, USERPROFILE: env.home, AGENTS_MAIN_ROOT: env.cfg });
  for (const k of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_PROJECT_DIR", "VSCODE_CC_PRUNE_FULL_SCAN_HOURS"]) delete e[k];
  for (const [k, v] of Object.entries(extra || {})) {
    if (v === undefined) delete e[k];
    else e[k] = v;
  }
  const t0 = Date.now();
  const r = cp.spawnSync(process.execPath, (nodeArgs || []).concat([CLI, "--extensions-dir", env.ext], args), { cwd: NEUTRAL, env: e, encoding: "utf8", timeout: 60000 });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "", t0, t1: Date.now() };
}

const pruneArgs = (env) => ["--prune-stub-sessions", "--claude-projects-dir", env.projects];
const incArgs = (env) => pruneArgs(env).concat(["--prune-incremental"]);
// multiIncArgs(roots): an incremental run over several session-store roots.
const multiIncArgs = (roots) => ["--prune-stub-sessions"].concat(...roots.map((r) => ["--claude-projects-dir", r]), ["--prune-incremental"]);

const titleLine = (sid) => JSON.stringify({ type: "custom-title", sessionId: sid, customTitle: "Alpha" });
const contentLine = (sid) => JSON.stringify({ type: "user", sessionId: sid, message: { role: "user", content: "hello" } });

// session(dir, sid, kind) -> path of <dir>/<sid>.jsonl; kind "stub" (title only) or "real".
function session(dir, sid, kind) {
  fs.mkdirSync(dir, { recursive: true });
  const p = path.join(dir, `${sid}.jsonl`);
  const body = kind === "real" ? `${contentLine(sid)}\n${titleLine(sid)}\n` : `${titleLine(sid)}\n`;
  fs.writeFileSync(p, body);
  return p;
}

// age(p, ms): set atime/mtime to ms (ctime/birthtime cannot be set; callers allow for them).
function age(p, ms) {
  const t = new Date(ms);
  fs.utimesSync(p, t, t);
}

const stampPath = (env) => path.join(env.home, ".claude", "vscode-cc-repair", "prune-stamp.json");
function readStamp(env) {
  try { return JSON.parse(fs.readFileSync(stampPath(env), "utf8")); } catch (_e) { return null; }
}
const stampText = (env) => (fs.existsSync(stampPath(env)) ? fs.readFileSync(stampPath(env), "utf8") : null);
// The single root entry of the stamp (each fixture has one session-store root).
function rootEntry(env) {
  const s = readStamp(env);
  if (!s || !s.roots) return null;
  const keys = Object.keys(s.roots);
  return keys.length === 1 ? Object.assign({ key: keys[0] }, s.roots[keys[0]]) : null;
}
// setRoot(env, fields): rewrite the single root entry's values, keeping its key.
function setRoot(env, fields) {
  const s = readStamp(env);
  const key = Object.keys(s.roots)[0];
  s.roots[key] = Object.assign({}, s.roots[key], fields);
  fs.writeFileSync(stampPath(env), JSON.stringify(s));
}

// modeLine(out) -> {mode, reason, changedDirs, launchDir, searched} or null.
function modeLine(out) {
  const m = /^prune-mode: (incremental|full) reason=(\S+) changed-dirs=(\d+) launch-dir=(found|not-found|none) searched=(\d+)$/m.exec(out);
  if (!m) return null;
  return { mode: m[1], reason: m[2], changedDirs: Number(m[3]), launchDir: m[4], searched: Number(m[5]) };
}
const lines = (out) => String(out).split(/\r?\n/);

// displaced(p): the stub left its name (renamed to a .bak beside it).
const displaced = (p) => !fs.existsSync(p) && fs.readdirSync(path.dirname(p)).some((n) => n.startsWith(path.basename(p)) && n.endsWith(".bak"));

function cleanup() {
  try { fs.rmSync(BASE, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
}

module.exports = {
  REPO, CLI, EXT_DIR, BODY_TRUTHY, BODY_FALSY, BODY_TWO_FALSY, MIN, HOUR, NEUTRAL,
  mkEnv, run, pruneArgs, incArgs, multiIncArgs, session, age, stampPath, readStamp, stampText, rootEntry, setRoot,
  modeLine, lines, displaced, cleanup,
};
