"use strict";
// Time arguments of the measurement CLIs. A UsageError is a wrong argument (exit 2 there).

const ISO_8601 = /^(\d{4}-\d\d-\d\d)(T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)?)?$/;

class UsageError extends Error {}

function parseTime(name, value) {
  const match = ISO_8601.exec(value);
  const ms = match ? Date.parse(value) : NaN;
  // Date.parse moves a day that does not exist (02-30) into the next month.
  const dayMs = match ? Date.parse(match[1]) : NaN;
  if (Number.isNaN(ms) || Number.isNaN(dayMs) || new Date(dayMs).toISOString().slice(0, 10) !== match[1]) {
    throw new UsageError(`--${name} is not an ISO 8601 time: ${value}`);
  }
  return ms;
}

const optionalTime = (name, value) => (value === undefined ? null : parseTime(name, value));

function parsePeriod(options) {
  const missing = ["since", "until"].filter((name) => options[name] === undefined);
  if (missing.length > 0) throw new UsageError(`missing required argument: ${missing.map((name) => `--${name}`).join(", ")}`);
  const since = parseTime("since", options.since);
  const until = parseTime("until", options.until);
  if (since > until) throw new UsageError("--since is later than --until");
  return { since, until };
}

module.exports = { UsageError, parseTime, optionalTime, parsePeriod };
