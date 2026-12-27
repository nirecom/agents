"use strict";
// Every time and call limit of the companion-issue extraction. Deadlines count from the start of main.js.
// COMPANION_LIMITS (a JSON object) overrides single keys, for tests.

const DEFAULTS = Object.freeze({
  ghCallMs: 10000,
  searchDeadlineMs: 25000,
  candidateDeadlineMs: 42000,
  totalDeadlineMs: 60000,
  ghTotal: 46,
  fixedCalls: 3,
  primaryCommentCalls: 2,
  candidateCalls: 10,
  candidateCommentCalls: 3,
  wipCalls: 12,
  searchCalls: 16,
  batchSize: 20,
  candidateMax: 200,
  searchLimit: 50,
  unreadableShown: 5,
});

// companion-stop.sh gives up after 5 s by itself; this is for a stop that hangs.
const STOP_BACKSTOP_MS = 8000;
// How long after the total deadline a WIP check that outlived its stop is ended by its own watchdog.
const WIP_BACKSTOP_MARGIN_SEC = 6;

function loadLimits(env = process.env) {
  const raw = env.COMPANION_LIMITS;
  if (raw === undefined || raw === "") return DEFAULTS;
  let given;
  try { given = JSON.parse(raw); } catch { throw new Error("COMPANION_LIMITS is not valid JSON"); }
  if (given === null || typeof given !== "object" || Array.isArray(given)) throw new Error("COMPANION_LIMITS is not a JSON object");
  for (const [key, value] of Object.entries(given)) {
    if (!Object.hasOwn(DEFAULTS, key)) throw new Error("COMPANION_LIMITS has an unknown key");
    if (!Number.isInteger(value) || value < 1) throw new Error(`COMPANION_LIMITS.${key} is not a positive integer`);
  }
  return Object.freeze({ ...DEFAULTS, ...given });
}

module.exports = { DEFAULTS, STOP_BACKSTOP_MS, WIP_BACKSTOP_MARGIN_SEC, loadLimits };
