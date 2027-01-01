"use strict";
// lang-check: ignore -- the Japanese notice below is user-facing output in the conversation language.
// Requests of the PM commands to change the shared record (#3383). The command writes `<ms>-<random>.pending.json`
// before it changes the PM state, and drops the `.pending` after; a pending file left by a command that stopped in
// between is judged by settlePending against the PM state. bin/cron-jobs reconcile sends the confirmed ones.

const childProcess = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const files = require("./files");
const { candidateOf, lc } = require("../../pm-session/pml2");

const PENDING = ".pending.json";
const LATE_MS = 10 * 60000;

const names = () => {
  try { return fs.readdirSync(files.requestsDir()).filter((n) => n.endsWith(".json")).sort(); } catch (_) { return []; }
};

// writePending({op: "init"|"promote"|"remove", repo, pm_id, level, at}) -> {path}; throws when it cannot be written.
function writePending({ op, repo, pm_id, level, at }) {
  const ms = Date.parse(at) || Date.now();
  const file = path.join(files.requestsDir(), `${ms}-${crypto.randomBytes(6).toString("hex")}${PENDING}`);
  files.writeJson(file, { v: 1, op, repo, pm_id, level, at, attempts: 0, last_error: null });
  return { path: file };
}

const commitPending = (file) => fs.renameSync(file, `${file.slice(0, -PENDING.length)}.json`);
const dropPending = (file) => fs.rmSync(file, { force: true });

// tookEffect(req, pm) -> whether the PM state shows the change the request was written for; pm is a listPms element.
function tookEffect(req, pm) {
  if (req.op === "remove") return !pm || pm.archived;
  if (!pm || pm.archived) return false;
  if (req.op === "init") return typeof pm.pm.repo === "string" && lc(pm.pm.repo) === lc(req.repo);
  if (req.op !== "promote") return false;
  const c = candidateOf(pm, req.repo);
  return c !== null && Date.parse(c.at) >= Date.parse(req.at);
}

// settlePending({entriesReport}) — confirms or drops every pending request; all stay while the PM lock is busy or a PM
// state file is unreadable. entriesReport is a report or a function returning one. A report read before the lock can
// miss a command that just finished and drop its request, so callers outside a test leave it out or pass a function.
function settlePending({ entriesReport } = {}) {
  if (!names().some((n) => n.endsWith(PENDING))) return;
  const scan = require("../../pm-session/scan");
  const { withPmLock, PmLockBusy } = require("../../pm-session/pm-lock");
  try {
    withPmLock(() => {
      const report = typeof entriesReport === "function" ? entriesReport() : entriesReport || scan.listPmFilesReport();
      if (report.unreadable.length > 0) return;
      const pms = scan.listPms(report.entries);
      for (const name of names().filter((n) => n.endsWith(PENDING))) {
        const file = path.join(files.requestsDir(), name);
        const req = files.readJson(file).value;
        if (req === null) continue;
        if (tookEffect(req, pms.find((p) => p.id === req.pm_id))) commitPending(file);
        else dropPending(file);
      }
    });
  } catch (e) {
    if (!(e instanceof PmLockBusy)) throw e;
  }
}

// spawnReconcile({from, root}, {spawn}) -> {ok, error}: starts `bin/cron-jobs reconcile` detached and never waits for
// it. A failed start is only reported: the request stays and the next start of the cron jobs sends it.
function spawnReconcile({ from, root }, deps = {}) {
  const spawn = deps.spawn || childProcess.spawn;
  try {
    const child = spawn(process.execPath, [path.join(root, "bin", "cron-jobs"), "reconcile", "--from", from], {
      detached: true, stdio: "ignore", windowsHide: true,
    });
    if (typeof child.on === "function") child.on("error", () => {});
    child.unref();
    return { ok: true, error: null };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// lateRequest(name, now) -> {error} when the request failed once or is older than LATE_MS, else null.
function lateRequest(name, now) {
  const file = path.join(files.requestsDir(), name);
  const { value, reason } = files.readJson(file);
  let at = value ? Date.parse(value.at) : NaN;
  if (!Number.isFinite(at)) {
    try { at = fs.statSync(file).mtimeMs; } catch (_) { return null; }
  }
  if (!(value && value.attempts >= 1) && now - at <= LATE_MS) return null;
  return { error: String((value ? value.last_error : reason) || "").replace(/\s+/g, " ").trim() };
}

// pendingNotice({now, root, lang}) -> one line for the PM block while a request waits too long, else null.
function pendingNotice({ now, root, lang }) {
  const late = names().map((n) => lateRequest(n, new Date(now).getTime())).filter(Boolean);
  if (late.length === 0) return null;
  const command = `node "${path.join(root, "bin", "cron-jobs").replace(/\\/g, "/")}" reconcile --from installer`;
  const error = late.map((r) => r.error).find(Boolean);
  if (lang === "japanese") {
    return `計測を担当する PC (repo primary host) の変更 ${late.length} 件が origin にまだ反映されていません${error ? ` (${error})` : ""}。今すぐ反映する command: ${command}`;
  }
  return `${late.length} change(s) of the repo primary host have not reached origin yet${error ? ` (${error})` : ""}. To send them now: ${command}`;
}

module.exports = { writePending, commitPending, dropPending, settlePending, spawnReconcile, pendingNotice };
