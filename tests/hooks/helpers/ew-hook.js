"use strict";
// Test-only helper (#1840, #3236): runs hooks/enforce-worktree.js as a child process with a
// synthetic PreToolUse payload in a fully pinned environment, and spells one path in the three
// notations Git Bash can hand the hook (MSYS mount, /<drive>/..., native). Not a test on its own
// (a .js file is a test only directly under tests/<category>/).

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const F = require("../../lib/worktree-leftover-fixture");

const HOOK = F.rel("hooks/enforce-worktree.js");
// NODE_OPTIONS reads a backslash as an escape, so the preload path is spelled with "/".
const SPAWN_LOG_JS = F.rel("tests/lib/node-spawn-log.js").replace(/\\/g, "/");
const DROP = [
  "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_CEILING_DIRECTORIES",
  "GIT_DISCOVERY_ACROSS_FILESYSTEM", "GIT_PREFIX", "GIT_OBJECT_DIRECTORY", "NODE_OPTIONS",
  "CLAUDE_CODE_SESSION_ID", "SCRATCHPAD", "WORKFLOW_OFF", "ENFORCE_WORKTREE_EXCLUDE",
  "ENFORCE_WORKTREE_EXCLUDE_REPOS", "ENFORCE_WORKTREE_ADDITIONAL_REPOS", "CLAUDE_PROJECT_DIR",
  "AGENTS_HOOK_DEBUG", "WORKFLOW_DECISION_TIME_LIMIT_MS", "TEST_NODE_SPAWN_LOG",
];

const fwd = (p) => p.replace(/\\/g, "/");

// A pinned environment rooted at `base`: an empty agents config (no ambient .env), empty state
// and transcript dirs, protected branch main. WORKFLOW_STATE_DIR / WORKFLOW_PLANS_DIR come from
// the caller's isolate(). `extra` wins; an `extra` value of undefined removes the variable.
function hookEnv(base, extra = {}) {
  const cfg = path.join(base, "cfg");
  for (const d of ["cfg", "agents-state", "transcripts"]) fs.mkdirSync(path.join(base, d), { recursive: true });
  if (!fs.existsSync(path.join(cfg, ".env"))) fs.writeFileSync(path.join(cfg, ".env"), "");
  const env = { ...process.env };
  for (const k of DROP) delete env[k];
  Object.assign(env, {
    ENFORCE_WORKTREE: "on", DEFAULT_BRANCHES: "main", AGENTS_MAIN_ROOT: cfg,
    AGENTS_STATE_DIR: path.join(base, "agents-state"), CLAUDE_TRANSCRIPT_BASE_DIR: path.join(base, "transcripts"),
  });
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return env;
}

// runHook(toolName, toolInput, {cwd, env, spawnLog}) -> {verdict, reason, records}
// verdict is "allow" | "block" | "crash:<rc>" | "other:<out>".
function runHook(toolName, toolInput, opts) {
  const payload = JSON.stringify({ session_id: "ew-hook-fixture", tool_name: toolName, tool_input: toolInput });
  const env = { ...opts.env };
  if (opts.spawnLog) Object.assign(env, { NODE_OPTIONS: `--require "${SPAWN_LOG_JS}"`, TEST_NODE_SPAWN_LOG: opts.spawnLog });
  const r = F.runNode([HOOK], { cwd: opts.cwd, input: payload, env, timeout: 60000 });
  const out = r.out.trim();
  let verdict;
  let reason = "";
  if (r.rc !== 0) verdict = `crash:${r.rc}:${r.err.slice(0, 400)}`;
  else if (out === "{}") verdict = "allow";
  else {
    try {
      const j = JSON.parse(out);
      verdict = j.decision === "block" ? "block" : `other:${out}`;
      reason = String(j.reason || "");
    } catch {
      verdict = `other:${out}`;
    }
  }
  let records = [];
  if (opts.spawnLog) {
    try {
      records = fs.readFileSync(opts.spawnLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    } catch {
      records = [];
    }
  }
  return { verdict, reason, records };
}

const GIT_RE = /(^|\/)git(\.exe)?( |$)/;
const recLine = (rec) => fwd([rec.cmd, ...rec.args].join(" "));
// Git processes the hook started; throws when the preload never reached the hook's own process.
function gitSpawnCount(records) {
  if (!records.some((rec) => rec.fn === "main" && /enforce-worktree\.js/.test(recLine(rec)))) {
    throw new Error("the spawn-log preload did not reach the hook process");
  }
  return records.filter((rec) => rec.fn !== "main" && GIT_RE.test(recLine(rec))).length;
}

// The MSYS mount of /tmp, or a skip reason. Measured with cygpath, never assumed. The root is the
// real directory cygpath names, whether or not it is os.tmpdir(): fixtures go under it (mountBase).
let mountCache;
function tmpMount() {
  if (mountCache !== undefined) return mountCache;
  mountCache = { root: null, skip: "" };
  if (process.platform !== "win32") {
    mountCache.skip = "MSYS mount notation exists only on win32";
    return mountCache;
  }
  const r = spawnSync("cygpath", ["-w", "/tmp"], { encoding: "utf8" });
  const win = r.status === 0 ? String(r.stdout).trim() : "";
  let real = null;
  try {
    real = win ? fs.realpathSync(win) : null;
  } catch {
    real = null;
  }
  if (!real) {
    mountCache.skip = `cygpath -w /tmp is unavailable or names no directory (${win || "no output"})`;
    return mountCache;
  }
  mountCache.root = real;
  return mountCache;
}

// A unique fixture base that the /tmp mount spelling reaches: under the cygpath-measured root when
// there is one (even when it is not os.tmpdir()), else under os.tmpdir(). The caller removes it.
function mountBase(prefix) {
  const root = tmpMount().root;
  return root ? fs.realpathSync(fs.mkdtempSync(path.join(root, prefix))) : F.makeBase(prefix);
}

// The three spellings of an absolute native path p (p must lie under mountBase() for mount).
function notations(p) {
  const native = fwd(p);
  const drive = /^([A-Za-z]):\//.test(native) ? `/${native[0].toLowerCase()}${native.slice(2)}` : native;
  const m = tmpMount();
  let mount = null;
  if (m.root && native.toLowerCase().startsWith(`${fwd(m.root).toLowerCase()}/`)) {
    mount = `/tmp${native.slice(fwd(m.root).length)}`;
  }
  return { native, drive, mount };
}

// A fixed MSYS mount spelling for the win32 block + hint checks. It needs neither cygpath nor
// /tmp == os.tmpdir(): the hook must reject the spelling itself, whatever it would resolve to.
const LITERAL_MOUNT = "/tmp/x";

// The notation hint the plan requires (wording is not fixed): names the target, says it is an
// MSYS mount spelling, and points at the drive-letter spelling.
function hasNotationHint(reason, target) {
  return reason.includes(target) && /MSYS/i.test(reason) && /drive[- ]letter/i.test(reason);
}

module.exports = { HOOK, LITERAL_MOUNT, fwd, hookEnv, runHook, gitSpawnCount, tmpMount, mountBase, notations, hasNotationHint };
