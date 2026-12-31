"use strict";
// hooks/workflow-run-tests/part-merge.js — replays run_parts into the factors still holding run_tests open (#3115).
// Rules: docs/architecture/claude-code/test-result-contract/partial-rerun.md.

const { hitTestId } = require("./hit-summary");

const MAX_PARTS = 50;

const isRebuild = (e) => e.selection === "full" && e.late !== true;
const listOf = (v) => (Array.isArray(v) ? v : []);

// The tests of `paths` this part shows as run: passed or failed, never skipped or unrunnable. A run whose
// selection is unknown shows nothing.
function allRan(e, paths) {
  if (!Array.isArray(e.selection)) return false;
  const ran = listOf(e.passed).concat(listOf(e.failing));
  return Array.isArray(paths) && paths.every((p) => ran.includes(p));
}

const emptyState = () => ({ failing: new Map(), hits: [], unlistedHits: [], unrunnable: new Map(), blind: [], unknown: [], truncated: [] });

function closeByPart(m, e) {
  const passed = listOf(e.passed);
  const absent = listOf(e.absent);
  // Absence held before this run; its own passes must not count towards closing an unknown part.
  for (const p of absent) m.failing.delete(p);
  const failuresClosed = m.failing.size === 0;
  for (const p of passed) m.failing.delete(p);
  if (e.hits === 0) m.hits = m.hits.filter((h) => h.path === null || !allRan(e, [h.path]));
  for (const p of [...m.unrunnable.keys()]) {
    if (absent.includes(p) || (e.unrunnable === 0 && allRan(e, [p]))) m.unrunnable.delete(p);
  }
  // A run that says again what every test of an unlisted shortage did replaces that shortage.
  const listed = Array.isArray(e.unrunnable_tests) ? e.unrunnable_tests.map((u) => u.path) : null;
  m.blind = m.blind.filter((b) => {
    if (!Array.isArray(b.selection)) return true;
    const left = b.selection.filter((p) => !absent.includes(p));
    if (left.length === 0 || allRan(e, left.filter((p) => listed === null || !listed.includes(p)))) return false;
    const again = e.unrunnable > 0 && listed === null && Array.isArray(e.selection);
    return !(again && left.every((p) => e.selection.includes(p)));
  });
  if (failuresClosed && e.green === true && Array.isArray(e.selection)) m.unknown = m.unknown.filter((u) => !u.enumerated);
}

function addUnrunnable(m, e) {
  if (!(e.unrunnable > 0)) return;
  if (!Array.isArray(e.unrunnable_tests)) {
    m.blind.push({ seq: e.seq, selection: e.selection, count: e.unrunnable });
    return;
  }
  for (const { path, missing } of e.unrunnable_tests) {
    const had = e.late === true && m.unrunnable.has(path) ? m.unrunnable.get(path).missing : [];
    m.unrunnable.set(path, { seq: e.seq, missing: had.includes(missing) ? had : had.concat(missing) });
  }
}

function addFactors(m, e) {
  const exits = e.exits && typeof e.exits === "object" ? e.exits : {};
  for (const p of listOf(e.failing)) m.failing.set(p, { seq: e.seq, exit: exits[p] === undefined ? null : exits[p] });
  const lines = listOf(e.hit_summary);
  for (const line of lines) {
    if (!m.hits.some((h) => h.line === line)) m.hits.push({ line, path: hitTestId(line), seq: e.seq });
  }
  if (e.hits > lines.length) m.unlistedHits.push({ seq: e.seq, count: e.hits - lines.length });
  addUnrunnable(m, e);
  if (e.selection === "unknown") m.unknown.push({ seq: e.seq, enumerated: e.enumerated === true });
  if (e.truncated === true) m.truncated.push({ seq: e.seq });
}

// An UNRUNNABLE accept follows its test and runtime, so it also covers a late report of the same shortage;
// one without a path (a record from before per-test lists) covers only the part it was given for.
function applyUnrunnableAccepts(m, accepts) {
  for (const a of accepts) {
    if (a.kind !== "unrunnable") continue;
    if (a.path === null) m.blind = m.blind.filter((b) => b.seq !== a.at_part);
    const u = m.unrunnable.get(a.path);
    if (!u) continue;
    u.missing = u.missing.filter((x) => x !== a.missing);
    if (u.missing.length === 0) m.unrunnable.delete(a.path);
  }
}

// openState(parts, accepts) -> what is still open after replaying the parts from the last full run on.
// accepts: the records in force (accept-record.js); a failure accept reaches the parts up to its at_part.
function openState(parts, accepts) {
  const inForce = listOf(accepts).filter((a) => a.state === "valid");
  const waiting = inForce.filter((a) => a.kind !== "unrunnable");
  let m = emptyState();
  const settleBefore = (seq) => {
    for (const a of waiting) {
      const f = m.failing.get(a.path);
      if (f && a.at_part < seq && f.seq <= a.at_part) m.failing.delete(a.path);
    }
  };
  for (const e of parts.slice(Math.max(parts.map(isRebuild).lastIndexOf(true), 0))) {
    settleBefore(e.seq);
    if (isRebuild(e)) m = emptyState();
    else if (e.late !== true) closeByPart(m, e);
    addFactors(m, e);
  }
  settleBefore(Infinity);
  applyUnrunnableAccepts(m, inForce);
  return m;
}

// openFactors(m) -> the open factors as plain records: { kind, seq, ... }. [] = nothing is open.
function openFactors(m) {
  const byPath = (map, kind, more) => [...map.keys()].sort().map((path) => ({ kind, seq: map.get(path).seq, path, ...more(map.get(path)) }));
  return [
    ...byPath(m.failing, "failure", () => ({})),
    ...m.hits.map((h) => (h.path === null ? { kind: "hit-unlisted", seq: h.seq, count: 1 } : { kind: "hit", seq: h.seq, path: h.path })),
    ...m.unlistedHits.map((h) => ({ kind: "hit-unlisted", seq: h.seq, count: h.count })),
    ...byPath(m.unrunnable, "unrunnable", (u) => ({ missing: u.missing.join(", ") })),
    ...m.blind.map((b) => ({ kind: "unrunnable-unlisted", seq: b.seq, count: b.count, selection: b.selection })),
    ...m.unknown.map((u) => ({ kind: "unknown", seq: u.seq, enumerated: u.enumerated })),
    ...m.truncated.map((t) => ({ kind: "truncated", seq: t.seq })),
  ];
}

// The merged values of run_tests for the parts, and the factors that hold it open.
function mergeParts(parts, accepts) {
  const m = openState(parts, accepts);
  const factors = openFactors(m);
  const failingTests = [...m.failing.keys()].sort();
  const count = (list) => list.reduce((n, x) => n + x.count, 0);
  return {
    failingTests,
    failingExits: Object.fromEntries(failingTests.filter((p) => m.failing.get(p).exit !== null).map((p) => [p, m.failing.get(p).exit])),
    hitCount: m.hits.length + count(m.unlistedHits),
    hitSummary: m.hits.map((h) => h.line),
    unrunnableCount: m.unrunnable.size + count(m.blind),
    unrunnableTests: factors.filter((f) => f.kind === "unrunnable").map(({ path, missing }) => ({ path, missing })),
    factors,
    open: factors.length > 0,
  };
}

// Over the cap the oldest part whose removal changes nothing is folded. Accepts are ignored, so a failure
// only an accept closes keeps its part. With no such part the oldest one goes and the last one is marked.
function foldParts(parts) {
  let out = parts;
  while (out.length > MAX_PARTS) {
    const key = (list) => JSON.stringify(openState(list, []), (_, v) => (v instanceof Map ? [...v].sort() : v));
    const whole = key(out);
    const at = out.findIndex((_, i) => key(out.filter((__, j) => j !== i)) === whole);
    if (at !== -1) {
      out = out.filter((_, j) => j !== at);
      continue;
    }
    out = out.slice(1);
    out[out.length - 1] = { ...out[out.length - 1], truncated: true };
  }
  return out;
}

module.exports = { MAX_PARTS, isRebuild, openState, mergeParts, foldParts };
