"use strict";
// hooks/lib/session-handover/stop-check.js — whether a session of a handover has ended (#3334). Both the session list
// and its job record must show it; anything unreadable counts as "not known to have ended".

const { readSessionsEntries, isPidAlive } = require("../claude-sessions");
const { readBackgroundRecord } = require("../claude-background-record");
const { claudeConfigDir } = require("../claude-config-dir");
const { ENDED } = require("../session-reservations/stage");

// sessions({deadline}) -> [{sessionId, pid, name?, kind?, status?}] | "unavailable" | "deadline-exceeded"
const sessions = (o) => readSessionsEntries(["sessionId", "pid", "name", "kind", "status"], {
  strict: true, emptyOk: true, optional: ["name", "kind", "status"], deadline: o && o.deadline,
});
const job = (attachId) => readBackgroundRecord(claudeConfigDir(), attachId);

// liveEntry(list, sid, isAlive) -> the entry of sid whose process runs, or null.
const liveEntry = (list, sid, isAlive) => list.find((e) => e.sessionId === sid && isAlive(e.pid)) || null;

// verdictOf(list, record, sid, isAlive) -> {stopped, reason}
function verdictOf(list, record, sid, isAlive) {
  if (!Array.isArray(list)) return { stopped: false, reason: "session-list-unreadable" };
  if (liveEntry(list, sid, isAlive)) return { stopped: false, reason: "session-still-running" };
  if (!record || !ENDED.includes(record.state)) return { stopped: false, reason: "job-not-ended" };
  return { stopped: true, reason: null };
}

// checkStopped({sid, attachId, deadlineAt}, deps?) -> {stopped, reason}. Synchronous: one look, no waiting.
function checkStopped({ sid, attachId, deadlineAt }, deps) {
  const d = Object.assign({ sessions, job, isPidAlive }, deps);
  return verdictOf(d.sessions({ deadline: deadlineAt }), d.job(attachId), sid, d.isPidAlive);
}

const POLL_MS = 500;

// waitStopped({sid, attachId, until}, deps) -> Promise<{stopped, reason}>: looks again until the clock passes `until`.
async function waitStopped({ sid, attachId, until }, d) {
  for (;;) {
    const r = verdictOf(await d.sessions(), await d.job(attachId), sid, d.isPidAlive);
    if (r.stopped || d.now() >= until) return r;
    await d.sleep(POLL_MS);
  }
}

module.exports = { sessions, job, liveEntry, checkStopped, waitStopped };
