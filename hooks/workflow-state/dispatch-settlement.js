"use strict";
// hooks/workflow-state/dispatch-settlement.js
// The one definition of dispatch order for workers that record an outcome (#2544).
// Order is the .dispatched marker mtime, ties broken by sequence; an unsequenced stem is seq "0".
// Every answer comes from which files exist in the session control dir, read as it
// stands: no command text, no state, and no legacy plans-dir payloads.
const fs = require("fs");
const path = require("path");
const { WORKER_NAMES, recordsOutcome } = require("../lib/worker-dispatch-registry");
const { outcomeFileName, ingestedMarkerName, abandonedMarkerName, payloadDigest } = require("../lib/worker-outcome-contract");
const { getSessionControlDir, assertRealControlDir } = require("./state-io/control-dir");

const DISPATCHED_SUFFIX = ".dispatched";

// Decimal strings, never Number: a 16-digit sequence exceeds the safe integer range.
function compareSeq(a, b) {
  const left = String(a);
  const right = String(b);
  if (left.length !== right.length) return left.length < right.length ? -1 : 1;
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

// { worker, seq } for a stem of an outcome-recording worker; null for anything else
// (another worker, a legacy-suffixed stem, a non-digit tail).
function parseStem(stem) {
  if (typeof stem !== "string") return null;
  for (const worker of WORKER_NAMES.filter(recordsOutcome)) {
    const base = `worker-${worker}`;
    if (stem === base) return { worker, seq: "0" };
    if (stem.startsWith(`${base}-`) && /^[0-9]+$/.test(stem.slice(base.length + 1))) {
      return { worker, seq: stem.slice(base.length + 1).replace(/^0+(?=[0-9])/, "") };
    }
  }
  return null;
}

function markerMtime(dir, name) {
  try {
    return fs.statSync(path.join(dir, name)).mtimeMs;
  } catch (_) {
    return 0;
  }
}

function latestIn(names, worker, dir) {
  let best = null;
  for (const name of names) {
    if (!name.endsWith(DISPATCHED_SUFFIX)) continue;
    const stem = name.slice(0, -DISPATCHED_SUFFIX.length);
    const parsed = parseStem(stem);
    if (parsed === null || parsed.worker !== worker) continue;
    const mtime = markerMtime(dir, name);
    const newer = best === null
      || mtime > best.mtime
      || (mtime === best.mtime && compareSeq(parsed.seq, best.seq) > 0);
    if (newer) best = { stem, seq: parsed.seq, mtime };
  }
  return best;
}

function latestDispatch({ sessionId, worker } = {}) {
  let dir;
  let names;
  try {
    dir = getSessionControlDir(sessionId);
    if (!assertRealControlDir(dir)) return null;
    names = fs.readdirSync(dir);
  } catch (_) {
    return null;
  }
  return latestIn(names, worker, dir);
}

const reasonOf = (what, e) => `${what}: ${e && e.message ? e.message : "unknown error"}`;

// Every dispatch of the worker, oldest first.
function dispatchedIn(names, worker, dir) {
  const out = [];
  for (const name of names) {
    if (!name.endsWith(DISPATCHED_SUFFIX)) continue;
    const stem = name.slice(0, -DISPATCHED_SUFFIX.length);
    const parsed = parseStem(stem);
    if (parsed === null || parsed.worker !== worker) continue;
    out.push({ stem, seq: parsed.seq, mtime: markerMtime(dir, name) });
  }
  return out.sort((a, b) => (a.mtime - b.mtime) || compareSeq(a.seq, b.seq));
}

// Every dispatch of the worker in dispatch order, with the file facts the four states come from
// (#3119): ingested, abandoned (settled), outcome (file present, trusted or not), late (a newer
// dispatch is ingested) and grantable (not late, not settled, and dispatched after every settlement
// of the worker; an equal mtime is not after). Only a grantable outcome may complete run_tests.
function deriveIn(names, worker, dir) {
  const present = new Set(names);
  const all = dispatchedIn(names, worker, dir);
  let lastSettled = -Infinity;
  for (const d of all) {
    if (present.has(abandonedMarkerName(d.stem))) lastSettled = Math.max(lastSettled, markerMtime(dir, abandonedMarkerName(d.stem)));
  }
  let newerIngested = false;
  const out = [];
  for (let i = all.length - 1; i >= 0; i -= 1) {
    const d = all[i];
    const ingested = present.has(ingestedMarkerName(d.stem));
    const abandoned = present.has(abandonedMarkerName(d.stem));
    const late = newerIngested;
    out.unshift(Object.assign({}, d, {
      ingested, abandoned, outcome: present.has(outcomeFileName(d.stem)), late,
      grantable: !late && !abandoned && d.mtime > lastSettled,
    }));
    newerIngested = newerIngested || ingested;
  }
  return out;
}

// deriveDispatches(dir, worker) — deriveIn over a control dir the caller has checked; throws on a scan failure.
function deriveDispatches(dir, worker) {
  return deriveIn(fs.readdirSync(dir), worker, dir);
}

// -> { stems: [{ stem, seq, mtime, late, abandoned, grantable }], reason? }: the worker's dispatches
// not yet consumed, in dispatch order — no .ingested, and not settled with no outcome. A settled
// stem whose outcome arrived stays here to be ingested with no grant. A scan failure carries a
// reason and must be read as "unconsumed dispatches cannot be seen", never as none (#3063).
function listUnconsumed({ sessionId, worker } = {}) {
  let all;
  try {
    const dir = getSessionControlDir(sessionId);
    if (!assertRealControlDir(dir)) return { stems: [] };
    all = deriveDispatches(dir, worker);
  } catch (e) {
    return { stems: [], reason: reasonOf("control dir scan failed", e) };
  }
  const stems = all
    .filter((d) => !d.ingested && !(d.abandoned && !d.outcome))
    .map(({ stem, seq, mtime, late, abandoned, grantable }) => ({ stem, seq, mtime, late, abandoned, grantable }));
  return { stems };
}

// isGrantable({ sessionId, worker, stem }) — whether that dispatch's outcome may grant completion now.
function isGrantable({ sessionId, worker, stem } = {}) {
  try {
    const dir = getSessionControlDir(sessionId);
    if (!assertRealControlDir(dir)) return false;
    const d = deriveDispatches(dir, worker).find((x) => x.stem === stem);
    return d !== undefined && d.grantable;
  } catch {
    return false;
  }
}

// Every unconsumed dispatch of each recording worker, in dispatch order.
// A scan failure is reported with a reason so callers treat it as unsettled.
function listUnsettled({ sessionId } = {}) {
  const unsettled = [];
  for (const worker of WORKER_NAMES.filter(recordsOutcome)) {
    const r = listUnconsumed({ sessionId, worker });
    if (r.reason) return { unsettled: [], reason: r.reason };
    for (const d of r.stems) unsettled.push({ worker, stem: d.stem, seq: d.seq });
  }
  return { unsettled };
}

// Whether the outcome a state entry was recorded from still stands as recorded:
// "match" (same bytes, ingested), "missing" (no outcome file) or "mismatch".
function outcomeSourceStatus({ sessionId, source } = {}) {
  if (source === null || typeof source !== "object" || typeof source.stem !== "string") return "missing";
  if (parseStem(source.stem) === null) return "mismatch";
  let dir;
  try {
    dir = getSessionControlDir(sessionId);
    if (!assertRealControlDir(dir)) return "missing";
  } catch (_) {
    return "mismatch";
  }
  let bytes;
  try {
    const p = path.join(dir, outcomeFileName(source.stem));
    if (!fs.lstatSync(p).isFile()) return "mismatch";
    bytes = fs.readFileSync(p);
  } catch (e) {
    return e && e.code === "ENOENT" ? "missing" : "mismatch";
  }
  if (payloadDigest(bytes) !== source.outcome_sha256) return "mismatch";
  return fs.existsSync(path.join(dir, ingestedMarkerName(source.stem))) ? "match" : "mismatch";
}

module.exports = {
  compareSeq, parseStem, latestDispatch, deriveDispatches, listUnconsumed, isGrantable, listUnsettled, outcomeSourceStatus,
};
