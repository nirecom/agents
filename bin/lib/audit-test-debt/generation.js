"use strict";
// bin/lib/audit-test-debt/generation.js — which run a scheduled test debt audit is (#3291): a new full generation,
// the rest of a running one, or a delta run from the last published Audit-Head. The record is read from the tip
// of origin's audit branch, else from the local last-marker (the trailer lines of the last published commit).
// A full record is {mode, started (epoch s), startHead, state: running|done, doneHead: <sha>|"none"}.
const fs = require("node:fs");
const { readAuditMarker, parseTrailers } = require("./pr");

const FULL_EVERY_DAYS = 7;

// calendarDays(fromEpoch, toEpoch) — host-local calendar dates between the two; DST switches never count.
function calendarDays(fromEpoch, toEpoch) {
  const day = (s) => { const d = new Date(s * 1000); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
  return Math.round((day(toEpoch) - day(fromEpoch)) / 86400000);
}

function readLastMarker(file) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch { return null; }
  return parseTrailers(text);
}

// pickRecord({tip, lastMarker}) -> {record, origin}: each from the tip first, then last-marker.
function pickRecord({ tip, lastMarker }) {
  return { record: (tip && tip.full) || (lastMarker && lastMarker.full) || null,
    origin: (tip && tip.head) || (lastMarker && lastMarker.head) || null };
}

// originUsable({git, cwd, sha}) — sha resolves to a commit and is an ancestor of HEAD in cwd.
function originUsable({ git, cwd, sha }) {
  if (!sha) return false;
  if (git(["rev-parse", "-q", "--verify", `${sha}^{commit}`], { cwd }).status !== 0) return false;
  return git(["merge-base", "--is-ancestor", sha, "HEAD"], { cwd }).status === 0;
}

// decideMode({full, record, originUsable, runStartEpoch, head}) -> {mode, fresh, full}: the transition table of #3291 D4.
function decideMode({ full, record, originUsable: usable, runStartEpoch, head }) {
  if (full || !record || !usable || (record.state === "done" && calendarDays(record.started, runStartEpoch) >= FULL_EVERY_DAYS)) {
    return { mode: "full", fresh: true, full: { mode: "full", started: runStartEpoch, startHead: head, state: "running",
      doneHead: record ? record.doneHead : "none" } };
  }
  const mode = record.state === "running" ? "full" : "delta";
  return { mode, fresh: false, full: Object.assign({}, record, { mode }) };
}

// completeGeneration({planPaths, runSeen, observed, full, head}) — a running generation becomes done at head once
// every plan path was seen this run or observed since Audit-Full-Started; any other record is returned unchanged.
function completeGeneration({ planPaths, runSeen, observed, full, head }) {
  if (full.state !== "running") return full;
  const seen = (p) => runSeen.has(p) || (observed.has(p) && observed.get(p).epoch >= full.started);
  return planPaths.every(seen) ? Object.assign({}, full, { state: "done", doneHead: head }) : full;
}

// readMarkers({repoDir, node, git, lastMarkerFile}) -> {originHead, tip, lastMarker}; `fetch --prune` runs first so a
// deleted audit branch leaves no stale tip behind.
function readMarkers({ repoDir, node, git, lastMarkerFile }) {
  const f = git(["fetch", "-q", "--prune", "origin"], { cwd: repoDir });
  if (f.status !== 0) throw new Error(`audit-test-debt: git fetch failed: ${String(f.stderr).trim().split(/\r?\n/)[0] || ""}`);
  const h = git(["rev-parse", "--verify", "refs/remotes/origin/HEAD^{commit}"], { cwd: repoDir });
  return { originHead: h.status === 0 ? h.stdout.trim() : null, tip: readAuditMarker({ git, cwd: repoDir, node }),
    lastMarker: readLastMarker(lastMarkerFile) };
}

// decideRun({markers, full, git, cwd, head, runStartEpoch}) -> decideMode's answer plus the delta origin.
function decideRun({ markers, full, git, cwd, head, runStartEpoch }) {
  const { record, origin } = pickRecord(markers);
  const usable = originUsable({ git, cwd, sha: origin });
  return Object.assign({ origin }, decideMode({ full, record, originUsable: usable, runStartEpoch, head }));
}

module.exports = { calendarDays, decideMode, pickRecord, readLastMarker, originUsable, completeGeneration, readMarkers,
  decideRun, FULL_EVERY_DAYS };
