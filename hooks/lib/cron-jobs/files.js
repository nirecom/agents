"use strict";
// The cron jobs' files on this PC (#3383). ~/.agents/cron-jobs holds what identifies and coordinates the PC and
// does not follow AGENTS_STATE_DIR; the job log and the install marker live in resolveLogDir().
// A JSON file with an unknown v or broken text is "unreadable": it is reported, never rewritten (last-read.json,
// a cache, is the exception). Paths are computed on every call, because the environment decides them.

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DEFAULT_MAX_ROTATED, resolveLogDir } = require("../jsonl-rotating-log");
const { toWindowsPath } = require("../branch-diff");

// --- BEGIN temporary: nightly-jobs → cron-jobs migration added 2026-12-31 ---
// deletion-condition: every PC is confirmed to keep only the cron-jobs timer (removed by a separate issue)
const LEGACY_LOG_NAME = "nightly-jobs.jsonl";
const LEGACY_MARKER_NAME = "nightly-install.json";
// --- END temporary: nightly-jobs → cron-jobs migration ---
const LOG_NAME = "cron-jobs.jsonl";
const MARKER_NAME = "cron-jobs-install.json";
const VERSION = 1;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const cronJobsDir = () => path.join(toWindowsPath(os.homedir()), ".agents", "cron-jobs");
const identifierPath = () => path.join(cronJobsDir(), "pc-identifier.json");
const lastReadPath = () => path.join(cronJobsDir(), "last-read.json");
const requestsDir = () => path.join(cronJobsDir(), "requests");
const lockPath = (name) => path.join(cronJobsDir(), `${name}.lock`);
const uninstalledPath = () => path.join(cronJobsDir(), "uninstalled.json");
const inLogDir = (name) => path.join(toWindowsPath(resolveLogDir()), name);
const logPath = () => inLogDir(LOG_NAME);
const markerPath = () => inLogDir(MARKER_NAME);

// readJson(file) -> {present, value, reason}; value is null unless the file holds a JSON object of a known v.
function readJson(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return { present: false, value: null, reason: null };
    return { present: true, value: null, reason: `${path.basename(file)} cannot be read (${e.code || e.message})` };
  }
  const bad = (why) => ({ present: true, value: null, reason: `${path.basename(file)} ${why}` });
  let value;
  try { value = JSON.parse(text); } catch (_) { return bad("is not JSON"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) return bad("is not a JSON object");
  if (value.v !== VERSION) return bad(`has an unknown v (${JSON.stringify(value.v)})`);
  return { present: true, value, reason: null };
}

const tmpOf = (file) => `${file}.${process.pid}-${crypto.randomBytes(4).toString("hex")}.tmp`;

// writeJson(file, obj) — replaces file in one step; throws when it cannot.
function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = tmpOf(file);
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(obj)}\n`);
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// publishNew(file, obj) -> {created, value}: creates file whole, or reads what another process published first
// (value null when that cannot be read). Throws where hard links are refused: no weaker way may name a PC.
function publishNew(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = tmpOf(file);
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(obj)}\n`);
    fs.linkSync(tmp, file);
    return { created: true, value: obj };
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
    return { created: false, value: readJson(file).value };
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// pcIdentifier({create}) -> {id, reason}; reason is set only when an identifier exists or was wanted and none is usable.
function pcIdentifier({ create = false } = {}) {
  const file = identifierPath();
  const read = () => {
    const r = readJson(file);
    if (!r.present) return null;
    if (r.value === null) return { id: null, reason: r.reason };
    if (typeof r.value.id !== "string" || !UUID_RE.test(r.value.id)) return { id: null, reason: `${path.basename(file)} holds no UUID` };
    return { id: r.value.id, reason: null };
  };
  const have = read();
  if (have || !create) return have || { id: null, reason: null };
  try {
    publishNew(file, { v: VERSION, id: crypto.randomUUID(), created_at: new Date().toISOString() });
  } catch (e) {
    return { id: null, reason: `${path.basename(file)} cannot be created (${e.code || e.message})` };
  }
  return read() || { id: null, reason: `${path.basename(file)} vanished after it was created` };
}

const readLastRead = () => readJson(lastReadPath()).value;
const writeLastRead = (obj) => writeJson(lastReadPath(), obj);

const readMarker = () => readJson(markerPath()).value;
const writeMarker = (obj) => writeJson(markerPath(), obj);
const clearMarker = () => fs.rmSync(markerPath(), { force: true });

// readUninstalled() -> {present, at, readable}; a mark that cannot be read still counts as present.
function readUninstalled() {
  const r = readJson(uninstalledPath());
  const at = r.value && Number.isFinite(Date.parse(r.value.at)) ? r.value.at : null;
  return { present: r.present, at, readable: at !== null };
}

const writeUninstalled = ({ at }) => writeJson(uninstalledPath(), { v: VERSION, at });

// liftUninstalled({before}) -> {lifted}: removes the mark unless it is newer than before. It is moved aside first and
// judged there, so a mark a concurrent uninstall writes is never the one deleted; a newer one is put back.
function liftUninstalled({ before }) {
  const mark = uninstalledPath();
  const aside = tmpOf(mark);
  try {
    fs.renameSync(mark, aside);
  } catch (e) {
    if (e.code === "ENOENT") return { lifted: false };
    throw e;
  }
  try {
    const { value } = readJson(aside);
    if (!value || !(Date.parse(value.at) > new Date(before).getTime())) return { lifted: true };
    try {
      publishNew(mark, value);
    } catch (_) {
      if (!fs.existsSync(mark)) fs.renameSync(aside, mark);
    }
    return { lifted: false };
  } finally {
    fs.rmSync(aside, { force: true });
  }
}

// mainCheckout() -> the main checkout of this repository, the default repoDir of every cron-jobs module. The
// session's working directory never decides it; a linked worktree is followed to its main checkout.
function mainCheckout() {
  const { defaultEnvFilePath } = require("../load-env");
  const dir = path.dirname(toWindowsPath(defaultEnvFilePath()));
  let linked = false;
  try { linked = fs.statSync(path.join(dir, ".git")).isFile(); } catch (_) { /* not a checkout */ }
  return (linked && require("../main-worktree/fs-discovery").mainWorktreeOfByFs(dir)) || dir;
}

// configValue(key) -> the exported value, else the main checkout's current .env value, else "".
function configValue(key) {
  const { getPristineProcessEnv, readEffectiveEnvFile } = require("../load-env");
  return getPristineProcessEnv()[key] || (readEffectiveEnvFile(mainCheckout()) || {})[key] || "";
}

const generationsOf = (live) => [live, ...Array.from({ length: DEFAULT_MAX_ROTATED }, (_, i) => `${live}.${i + 1}`)];
const logExists = () => generationsOf(logPath()).some((p) => fs.existsSync(p)) || legacyExists("log");
const markerExists = () => fs.existsSync(markerPath()) || legacyExists("marker");

module.exports = {
  cronJobsDir, identifierPath, lastReadPath, requestsDir, lockPath, uninstalledPath, logPath, markerPath,
  readJson, writeJson, publishNew, pcIdentifier, readLastRead, writeLastRead, readMarker, writeMarker, clearMarker,
  readUninstalled, writeUninstalled, liftUninstalled, mainCheckout, configValue, generationsOf, logExists, markerExists,
};

// --- BEGIN temporary: nightly-jobs → cron-jobs migration added 2026-12-31 ---
// deletion-condition: every PC is confirmed to keep only the cron-jobs timer (removed by a separate issue)
const legacyLogPath = () => inLogDir(LEGACY_LOG_NAME);
const legacyMarkerPath = () => inLogDir(LEGACY_MARKER_NAME);
// Until the install is re-run on this PC, the old files are what shows that jobs ran or are installed here.
function legacyExists(kind) {
  return kind === "log" ? generationsOf(legacyLogPath()).some((p) => fs.existsSync(p)) : fs.existsSync(legacyMarkerPath());
}
Object.assign(module.exports, { legacyLogPath, legacyMarkerPath });
// --- END temporary: nightly-jobs → cron-jobs migration ---
