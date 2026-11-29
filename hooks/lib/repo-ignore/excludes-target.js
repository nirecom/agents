"use strict";
// Where the global ignore layer lives (#3166): git's default file, the core.excludesFile target
// resolved outside any repository (system / global scope only), and the record of that target
// kept under the workflow state root so the next run can apply it before spawning git.

const fs = require("fs");
const os = require("os");
const path = require("path");
const childProcess = require("child_process");

const { toWindowsPath } = require("../branch-diff");
const { writeAtomic } = require("./managed-block");
const { withoutGitRepoEnv } = require("../main-worktree");

const CONFIG_ENV = ["GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT"];

function absOrNull(raw) {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const v = toWindowsPath(raw.trim());
  return path.isAbsolute(v) ? path.resolve(v) : null;
}

function defaultGlobalIgnorePath() {
  const xdg = absOrNull(process.env.XDG_CONFIG_HOME);
  if (xdg) return path.join(xdg, "git", "ignore");
  const home = absOrNull(process.env.HOME) || os.homedir();
  return path.join(home, ".config", "git", "ignore");
}

function recordDir() {
  try {
    return path.join(require("../../workflow-state/state-io/state-root").getStateRoot(), "global-ignore");
  } catch (_e) {
    return null;
  }
}

function readRecord() {
  const dir = recordDir();
  if (dir === null) return null;
  try {
    const v = fs.readFileSync(path.join(dir, "excludes-target.txt"), "utf8").trim();
    return absOrNull(v);
  } catch (_e) {
    return null;
  }
}

// <target> null empties the record. -> true when written; never throws.
function writeRecord(target) {
  const dir = recordDir();
  if (dir === null) return false;
  const file = path.join(dir, "excludes-target.txt");
  try {
    fs.mkdirSync(dir, { recursive: true });
    let mode;
    try {
      mode = fs.statSync(file).mode & 0o7777;
    } catch (_e) {
      mode = undefined;
    }
    writeAtomic(file, `${target === null ? "" : target}\n`, mode);
    return true;
  } catch (_e) {
    return false;
  }
}

// -> { status: "resolved", path } | { status: "none" } | { status: "relative", value }
//  | { status: "skipped" } | { status: "failed", detail }
function resolveExcludesTarget({ timeoutMs }) {
  if (!(timeoutMs > 0)) return { status: "skipped" };
  const dir = recordDir();
  if (dir === null) return { status: "failed", detail: "no workflow state root" };
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (e) {
    return { status: "failed", detail: e.message };
  }
  try {
    fs.lstatSync(path.join(dir, ".git"));
    return { status: "failed", detail: `${dir} holds a .git entry` };
  } catch (e) {
    if (!e || e.code !== "ENOENT") return { status: "failed", detail: (e && e.message) || String(e) };
  }
  const r = withoutGitRepoEnv(() => childProcess.spawnSync("git", ["config", "--show-scope", "--get", "--path", "core.excludesFile"], {
    cwd: dir, encoding: "utf8", timeout: timeoutMs, windowsHide: true,
  }), { drop: CONFIG_ENV, set: { GIT_CEILING_DIRECTORIES: path.dirname(dir) } });
  if (r.error || r.status === null) return { status: "failed", detail: (r.error && r.error.message) || "git did not finish" };
  if (r.status === 1) return { status: "none" };
  if (r.status !== 0) return { status: "failed", detail: `git config exited ${r.status}: ${String(r.stderr || "").trim()}` };
  const line = String(r.stdout || "").split(/\r?\n/)[0];
  const tab = line.indexOf("\t");
  const scope = tab === -1 ? "" : line.slice(0, tab);
  const value = tab === -1 ? line : line.slice(tab + 1);
  if (scope !== "system" && scope !== "global") return { status: "failed", detail: `core.excludesFile comes from the ${scope || "unknown"} scope` };
  const abs = absOrNull(value);
  if (abs === null) return { status: "relative", value };
  return { status: "resolved", path: abs };
}

module.exports = { defaultGlobalIgnorePath, readRecord, writeRecord, resolveExcludesTarget };
