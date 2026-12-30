"use strict";
// The one record of a codex usage limit in force, shared by every session of this machine.
//   readLimit(now) -> the recovery time, or null (absent, unreadable or over);
//   writeLimit(resetAt, now) -> the time that remains recorded: the later of the new one and the one in force;
//   clearLimit() -> the time that was recorded, or null; throws when the record cannot be removed.

const fs = require("fs");
const { stateRootFile, readJsonFile, writeJsonAtomic } = require("../state-root-file");

const FILE_NAME = "codex-usage-limit";
const CLASS = "usage-limit";

function recordedTime(file) {
  const record = readJsonFile(file);
  if (!record || record.class !== CLASS || typeof record.resetAt !== "string") return null;
  const time = new Date(record.resetAt);
  return Number.isNaN(time.getTime()) ? null : time;
}

function readLimit(now) {
  let time;
  try {
    time = recordedTime(stateRootFile(FILE_NAME));
  } catch {
    return null; // no state root: nothing can be recorded
  }
  return time && time > now ? time : null;
}

function writeLimit(resetAt, now) {
  const inForce = readLimit(now);
  if (inForce && inForce >= resetAt) return inForce;
  writeJsonAtomic(stateRootFile(FILE_NAME), { class: CLASS, resetAt: resetAt.toISOString() });
  return resetAt;
}

function clearLimit() {
  const file = stateRootFile(FILE_NAME);
  const time = recordedTime(file);
  fs.rmSync(file, { force: true });
  return time;
}

module.exports = { readLimit, writeLimit, clearLimit };
