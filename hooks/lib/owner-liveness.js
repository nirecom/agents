"use strict";
// Whether the process that owns a lock or a dispatch still runs (#3119), shared by the PM lock and
// the worker dispatcher. ownerLiveness -> "alive" | "dead" | "unknown"; only "dead" is proof.
// Order: foreign or missing owner (unknown), signal 0 (dead on any error but EPERM), a reboot
// since the record (dead), then the start time within budgetMs (pid reuse is dead; unreadable is
// unknown; a match past deadline_at is unknown). Fields absent from an owner are not judged on.
// ownerRecord({timeoutSeconds}) -> the owner a dispatcher writes into its .dispatched marker.

const os = require("os");
const PST = require("./process-start-time");

const START_SLACK_MS = 2000;
const START_TIME_TIMEOUT_MS = 1000;
// os.uptime() never runs backwards within one boot; a drop past this slack is a reboot.
const REBOOT_SLACK_MS = 600000;
const DEADLINE_SLACK_S = 600;
const DEFAULT_TIMEOUT_S = 120;
const MAX_TIMEOUT_S = 21600;

function signalSays(kill, pid) {
  try {
    kill(pid, 0);
    return "alive";
  } catch (e) {
    return e && e.code === "EPERM" ? "alive" : "dead";
  }
}

// ownerLiveness(owner, {startTimeOf?, budgetMs?, now?, uptimeMs?, kill?})
function ownerLiveness(owner, opts) {
  const o = opts || {};
  if (!owner || typeof owner !== "object" || !Number.isInteger(owner.pid) || owner.pid <= 0) return "unknown";
  if (owner.host && owner.host !== os.hostname()) return "unknown";
  if (owner.platform && owner.platform !== process.platform) return "unknown";
  const kill = o.kill || process.kill.bind(process);
  if (signalSays(kill, owner.pid) === "dead") return "dead";
  const uptimeMs = Number.isFinite(o.uptimeMs) ? o.uptimeMs : os.uptime() * 1000;
  if (Number.isFinite(owner.uptime_ms) && uptimeMs + REBOOT_SLACK_MS < owner.uptime_ms) return "dead";
  if (!Number.isFinite(owner.start_ms)) return "unknown";
  const budgetMs = Number.isFinite(o.budgetMs) ? o.budgetMs : START_TIME_TIMEOUT_MS;
  if (budgetMs <= 0) return "unknown";
  const startTimeOf = o.startTimeOf || PST.startTimeOf;
  const st = startTimeOf(owner.pid, { timeoutMs: budgetMs });
  if (!st || !st.ok || !Number.isFinite(st.ms)) return "unknown";
  if (Math.abs(st.ms - owner.start_ms) > START_SLACK_MS) return "dead";
  if (owner.deadline_at === undefined) return "alive";
  const now = Number.isFinite(o.now) ? o.now : Date.now();
  return Date.parse(owner.deadline_at) >= now ? "alive" : "unknown";
}

function ownerRecord({ timeoutSeconds } = {}) {
  const t = Number.isFinite(timeoutSeconds) && timeoutSeconds >= 1 && timeoutSeconds <= MAX_TIMEOUT_S
    ? timeoutSeconds
    : DEFAULT_TIMEOUT_S;
  const now = Date.now();
  return {
    at: new Date(now).toISOString(),
    pid: process.pid,
    start_ms: PST.selfStartTimeMs(),
    host: os.hostname(),
    platform: process.platform,
    uptime_ms: os.uptime() * 1000,
    deadline_at: new Date(now + (t + DEADLINE_SLACK_S) * 1000).toISOString(),
  };
}

module.exports = { ownerLiveness, ownerRecord, START_SLACK_MS, START_TIME_TIMEOUT_MS };
