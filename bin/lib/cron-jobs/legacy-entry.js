"use strict";
// --- BEGIN temporary: audit-test-debt → cron-jobs migration added 2026-12-31 ---
// deletion-condition: every PC is confirmed to keep only the cron-jobs timer (removed by a separate issue)
// The old audit-test-debt timer starts bin/audit-test-debt itself, so the end of an audit is where that timer can be
// replaced by the cron-jobs one. A failure is told in one line and never changes the exit code of the audit.

const path = require("node:path");
const { spawnSync } = require("node:child_process");
const files = require("../../../hooks/lib/cron-jobs/files");
const { createScheduler, oneLine } = require("./scheduler");

const OLD_TIMER = "audit-test-debt";
// 240 s for change.lock and 110 s of holding it, rounded up.
const TIMEOUT_MS = 360000;

function spawnReconcileChild({ from, timeoutMs }) {
  return spawnSync(process.execPath, [path.join(files.mainCheckout(), "bin", "cron-jobs"), "reconcile", "--from", from], {
    encoding: "utf8", timeout: timeoutMs, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  });
}

function lineOf(r) {
  const cut = r && r.error && r.error.code === "ETIMEDOUT";
  if (r && !r.error && r.status === 0) return null;
  const said = r ? oneLine(r.stderr) || oneLine(r.stdout) || oneLine(r.error && (r.error.message || r.error)) : "";
  const how = cut ? "timed out" : `ended with exit ${r ? r.status : "unknown"}`;
  return `cron-jobs: the replacement of the old ${OLD_TIMER} timer ${how}${said ? `: ${said}` : ""}`;
}

// afterAudit({scheduler, spawnReconcile, env, timeoutMs}) -> {called, line}. Under a runner (CRON_JOBS_RUN_ID) the runner
// itself brings the timers in line.
async function afterAudit({ scheduler, spawnReconcile = spawnReconcileChild, env = process.env, timeoutMs = TIMEOUT_MS } = {}) {
  if (env.CRON_JOBS_RUN_ID) return { called: false, line: null };
  let called = false;
  try {
    const listed = (scheduler || createScheduler()).list();
    if (!listed.ok) return { called, line: `cron-jobs: the timers cannot be read, so an old ${OLD_TIMER} timer would stay: ${oneLine(listed.reason)}` };
    if (!listed.timers.some((t) => t.name === OLD_TIMER)) return { called, line: null };
    called = true;
    return { called, line: lineOf(await spawnReconcile({ from: "legacy-audit", timeoutMs })) };
  } catch (e) {
    return { called, line: `cron-jobs: the old ${OLD_TIMER} timer was not replaced: ${oneLine(e.message)}` };
  }
}

module.exports = { afterAudit };
// --- END temporary: audit-test-debt → cron-jobs migration ---
