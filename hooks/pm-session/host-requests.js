"use strict";
// The PM commands' side of the repo primary host (#3383): which repo a PM record names, and the request a command
// leaves when it may move the shared record. Inside the PM lock: guard(run) around the command, ask() just before
// its PM record is written, confirm() just after. After the lock: announce() starts the background process and
// tells the user. No step here ever fails the command.

const path = require("node:path");
const enqueue = require("../lib/cron-jobs/enqueue");
const files = require("../lib/cron-jobs/files");
const targets = require("../lib/cron-jobs/target-repo");
const { toWindowsPath } = require("../lib/branch-diff");
const { lc } = require("./pml2");

const LOCAL = "local:";

// recordRepo({home, originFailed, cwd}) -> the repo field of a PM record: owner/repo, local:<git common dir> for a
// repository without an origin, or null outside a repository and when the origin cannot be read.
function recordRepo({ home, originFailed, cwd }) {
  if (home) return home;
  if (originFailed) return null;
  try {
    return targets.targetRepo({ repoDir: toWindowsPath(cwd), spawnGit: false }).names.find((n) => n.startsWith(LOCAL)) || null;
  } catch (_) {
    return null;
  }
}

// target() -> targetRepo of the repo the cron jobs measure; git runs only when the files do not name the origin.
function target() {
  const byFiles = targets.targetRepo({ spawnGit: false });
  return byFiles.reason ? targets.targetRepo({}) : byFiles;
}

const mainName = (t) => t.names.find(targets.isForgeName) || t.names[0] || null;

// The three below answer the name the request carries, or null when the command does not concern the target repo.
const targetOfRepo = (repo) => (repo && target().names.find((n) => lc(n) === lc(repo))) || null;

function targetOfPromote({ all, repos }) {
  const t = target();
  return all ? mainName(t) : t.names.find((n) => repos.some((r) => lc(r) === lc(n))) || null;
}

// A PM whose repo is unknown counts: the background process checks every condition again before it changes anything.
function targetOfEndingPm(entry) {
  const t = target();
  const { pms, unknown } = targets.targetPms({ entriesReport: { entries: [entry], unreadable: [] }, target: t });
  return pms.length + unknown.length > 0 ? mainName(t) : null;
}

function settle() {
  try { enqueue.settlePending(); } catch (_) { /* a pending request is judged again later */ }
}

// guard(run) -> run's result; a request left pending by a stopped command is judged before run, and one left by a run
// that refused, stopped or threw is judged after it.
function guard(run) {
  settle();
  let done = false;
  try {
    const r = run();
    done = !(r && r.block);
    return r;
  } finally {
    if (!done) settle();
  }
}

// ask(slot, {op, pm_id, level, at}, repoOf) — writes the pending request into slot when repoOf() names the target repo.
function ask(slot, req, repoOf) {
  try {
    const repo = repoOf();
    if (repo === null) return;
    slot.op = req.op;
    slot.path = enqueue.writePending({ ...req, repo }).path;
  } catch (e) {
    slot.op = req.op;
    slot.error = e.code || e.message;
  }
}

// confirm(slot, wrote) — the PM record holds the change (wrote false: it was written without it).
function confirm(slot, wrote = true) {
  if (!slot.path) return;
  try {
    if (wrote) enqueue.commitPending(slot.path);
    else {
      enqueue.dropPending(slot.path);
      slot.op = null;
    }
  } catch (_) { /* the background process judges the pending file */ }
}

const ASKED = "The repo primary host of this repo is being updated in the background";
const TIMER = "; if the cron-jobs timer of this PC was turned off by hand, it is turned on again";

// announce(slot, r) -> r with the line about the request; starts the background process. Call it outside the PM lock.
function announce(slot, r) {
  if (!slot.op || !r || r.block) return r;
  let line;
  try {
    const root = files.mainCheckout();
    if (slot.path) {
      enqueue.spawnReconcile({ from: "pm", root });
      line = `${ASKED}${slot.op === "remove" ? "" : TIMER}.`;
    } else {
      const command = `node "${path.join(root, "bin", "cron-jobs").replace(/\\/g, "/")}" reconcile --from installer`;
      line = `The request to update the repo primary host could not be saved (${slot.error}). To register the timer by hand: ${command}`;
    }
  } catch (_) {
    return r;
  }
  return Object.assign({}, r, { context: r.context ? `${r.context}\n[pm-session] ${line}` : r.context, notice: r.notice ? `${r.notice} ${line}` : r.notice });
}

module.exports = { recordRepo, targetOfRepo, targetOfPromote, targetOfEndingPm, guard, ask, confirm, announce };
