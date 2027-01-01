"use strict";
// SessionStart step of a PM session (#3383): a PM record from before the repo field gets the repo of the cwd, with the
// init request /pm-init would have left, and requests that wait are handed to a background process. It adds no line and
// never removes a request.

const fs = require("node:fs");
const enqueue = require("../lib/cron-jobs/enqueue");
const files = require("../lib/cron-jobs/files");
const host = require("../pm-session/host-requests");
const S = require("../pm-session/schema");
const scan = require("../pm-session/scan");
const { pml2Of } = require("../pm-session/pml2");
const { withPmLock, PmLockBusy } = require("../pm-session/pm-lock");
const io = require("../workflow-state/state-io");
const { toWindowsPath } = require("../lib/branch-diff");

const ORIGIN_TIMEOUT_MS = 1000;
const LOCK_WAIT_MS = 1500;

// repoOfCwd(cwd, timeoutMs) -> the repo field for a PM opened in cwd, or null.
function repoOfCwd(cwd, timeoutMs) {
  const { readOriginUrl } = require("../workflow-gate/gh-detect");
  const { homeRepoFromOrigin } = require("../lib/home-repo");
  const dir = toWindowsPath(cwd);
  const r = readOriginUrl(dir, { timeoutMs });
  return host.recordRepo({ home: r.url ? homeRepoFromOrigin(r.url) : null, originFailed: r.failed, cwd: dir });
}

// fillRepo(sid, repo) — runs in the PM lock. The repo is left out when its request cannot be written, so the next
// session start tries both again.
function fillRepo(sid, repo) {
  const { entries } = scan.listPmFilesReport();
  const me = entries.find((e) => e.session_id === sid);
  if (!me || me.pm.repo || me.pm.archived_at || typeof me.pm.id !== "string" || !scan.isCurrentGeneration(sid, entries)) return;
  const slot = {};
  const holder = pml2Of(repo, scan.listActivePms(entries));
  const level = holder && holder.id === me.pm.id ? "pml2" : "pml1";
  host.ask(slot, { op: "init", pm_id: me.pm.id, level, at: new Date().toISOString() }, () => host.targetOfRepo(repo));
  if (slot.error) return;
  io.updateTopLevel(sid, (rec) => { if (S.isActivePm(rec) && !rec.pm.repo) rec.pm.repo = repo; });
  host.confirm(slot);
}

function anyRequest() {
  try { return fs.readdirSync(files.requestsDir()).some((n) => n.endsWith(".json")); } catch (_) { return false; }
}

// run({sessionId, cwd, deadline, reserveMs}) -> [] (no lines); waits for the PM lock only within the hook's time.
function run({ sessionId, cwd, deadline, reserveMs }) {
  const st = io.readRawState(sessionId);
  if (!S.isActivePm(st)) return [];
  const originMs = st.pm.repo ? 0 : deadline.sliceMs(ORIGIN_TIMEOUT_MS, reserveMs);
  const repo = originMs > 0 ? repoOfCwd(cwd, originMs) : null;
  const waitMs = repo ? deadline.sliceMs(LOCK_WAIT_MS, reserveMs) : 0;
  if (waitMs > 0) {
    try {
      withPmLock(() => host.guard(() => fillRepo(sessionId, repo)), { waitMs });
    } catch (e) {
      if (!(e instanceof PmLockBusy)) throw e;
    }
  }
  if (anyRequest()) enqueue.spawnReconcile({ from: "session", root: files.mainCheckout() });
  return [];
}

module.exports = { run };
