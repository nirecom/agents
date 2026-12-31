"use strict";
// State a skill driver keeps between its calls (#3331), in <sid>.control/: driver-<name>.state.json is
// the driver's own object, driver-<name>.attempts.json counts tries per item. No transition lives here.
// Two files, so that counting never rewrites the state and saving never resets a count.
//   saveState(sid, driver, state)              throws when the state was not stored
//   loadState(sid, driver)                     {ok, data} | {error: not_found|unreadable|malformed, message}
//   countAttempt(sid, driver, item, limit)     {count, exceeded}; throws when the counts are lost or broken
// All three throw on an invalid sid or driver name.

const fs = require("fs");
const { controlPath, assertValidControlSid } = require("../../../hooks/workflow-state/state-io/control-dir");
const { writeJsonAtomic } = require("../../lib/state-root-file");

const DRIVER_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function assertNames(sid, driver) {
  assertValidControlSid(sid);
  if (typeof driver !== "string" || !DRIVER_RE.test(driver)) {
    throw new Error(`driver-state: invalid driver name: ${JSON.stringify(driver)}`);
  }
}

function read(sid, name) {
  let text;
  try {
    text = fs.readFileSync(controlPath(sid, name), "utf8");
  } catch (e) {
    return { error: e.code === "ENOENT" ? "not_found" : "unreadable", message: `${name}: ${e.message}` };
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { error: "malformed", message: `${name}: ${e.message}` };
  }
  return isObject(data) ? { ok: true, data } : { error: "malformed", message: `${name}: not a JSON object` };
}

function write(sid, name, value) {
  writeJsonAtomic(controlPath(sid, name, { forWrite: true }), value);
}

function saveState(sid, driver, state) {
  assertNames(sid, driver);
  if (!isObject(state)) throw new TypeError("driver-state: a state must be an object");
  write(sid, `driver-${driver}.state.json`, state);
}

function loadState(sid, driver) {
  assertNames(sid, driver);
  return read(sid, `driver-${driver}.state.json`);
}

function countAttempt(sid, driver, item, limit) {
  assertNames(sid, driver);
  if (typeof item !== "string" || item === "") throw new TypeError("driver-state: an item must be a non-empty string");
  if (!Number.isInteger(limit) || limit < 0) throw new TypeError("driver-state: a limit must be a non-negative integer");
  const name = `driver-${driver}.attempts.json`;
  const stored = read(sid, name);
  if (!stored.ok && stored.error !== "not_found") throw new Error(`driver-state: ${stored.error} attempt counts: ${stored.message}`);
  // A Map, because an item may be named like a member of Object.prototype.
  const counts = new Map(stored.ok ? Object.entries(stored.data) : []);
  const before = counts.has(item) ? counts.get(item) : 0;
  if (!Number.isInteger(before) || before < 0) throw new Error(`driver-state: malformed attempt count of ${item}`);
  counts.set(item, before + 1);
  write(sid, name, Object.fromEntries(counts));
  return { count: before + 1, exceeded: before + 1 > limit };
}

module.exports = { saveState, loadState, countAttempt };
