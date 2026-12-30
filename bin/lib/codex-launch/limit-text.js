"use strict";
// The user-facing line for a codex usage limit: limitText(resetAt) with a known recovery time, or null for unknown.
// One line without double quotes: callers put it into JSON, Markdown and shell output.

const pad = (n) => String(n).padStart(2, "0");

function localTime(date) {
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function limitText(resetAt) {
  if (resetAt === null) {
    return "USAGE-LIMIT: codex has reached its usage limit or is out of credits; the recovery time is unknown, and the next review tries codex again";
  }
  return `USAGE-LIMIT: codex has reached its usage limit; reviews return to codex automatically after ${localTime(resetAt)} local time, no action is needed (optional, if the limit was lifted earlier: bin/codex-usage-limit-clear)`;
}

module.exports = { limitText, localTime };
