"use strict";
// hooks/workflow-run-tests/accept-record.js — run_tests.failure_accepts: which failing or UNRUNNABLE test was
// settled without passing, and up to which part the accept reaches (#3115). Failure accepts are one per
// path, UNRUNNABLE accepts one per path and missing runtime. Comparing a failure with its earlier accept is
// the judgment's work: bin/workflow/lib/run-tests-baseline-evidence/accept-carry.js.

const path = require("path");
const {
  UNRUNNABLE_ACCEPT_BASIS, BASELINE_AUTO_BASIS, BASELINE_BLOCK_ACCEPT_BASIS, BASELINE_PROOF_BASIS, PROVEN_CLASSES,
} = require("../lib/run-tests-completion-note");
const { isDiffBound } = require(path.join(__dirname, "..", "..", "bin", "workflow", "lib", "run-tests-baseline-evidence", "disposition"));
const { isRebuild, runsOf, openState } = require("./part-merge");

const KIND_BASIS = {
  block: BASELINE_BLOCK_ACCEPT_BASIS, auto: BASELINE_AUTO_BASIS, unrunnable: UNRUNNABLE_ACCEPT_BASIS, proof: BASELINE_PROOF_BASIS,
};
const ACCEPT_BASES = Object.values(KIND_BASIS);
const EMPTY = {
  class: null, detail: null, exit: null, new_lines: null, base_observation: null, scope: null, digest: null, missing: null, reason: null, note: null,
};

const isText = (v) => typeof v === "string" && v !== "";
const isTextOrNull = (v) => v === null || v === undefined || typeof v === "string";
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isNewLines = (v) => Array.isArray(v) || (isObject(v) && Number.isInteger(v.count) && Array.isArray(v.head));

// The commit gate re-computes the scope and digest of these, so a record without them accepts nothing.
const needsBinding = (a) => a.kind === "block" || (a.kind === "auto" && isDiffBound(a));

function isAccept(a) {
  if (!isObject(a) || !Object.keys(KIND_BASIS).includes(a.kind) || !["valid", "recheck"].includes(a.state)) return false;
  if (!Number.isInteger(a.at_part) || !isTextOrNull(a.reason) || !isTextOrNull(a.note)) return false;
  if (a.kind === "unrunnable") return (a.path === null || isText(a.path)) && isText(a.missing);
  return isText(a.path) && isText(a.class) && isTextOrNull(a.detail) && (a.exit === null || Number.isInteger(a.exit))
    && isNewLines(a.new_lines) && isTextOrNull(a.scope) && isTextOrNull(a.digest)
    && (!needsBinding(a) || (isText(a.scope) && isText(a.digest)));
}

// readAccepts(entry) -> { present, readable, list }. One broken record makes the whole list unreadable, and
// an unreadable list accepts nothing (fail-closed).
function readAccepts(entry) {
  const v = entry ? entry.failure_accepts : undefined;
  if (v === undefined || v === null) return { present: false, readable: true, list: [] };
  const readable = Array.isArray(v) && v.every(isAccept);
  return { present: true, readable, list: readable ? v : [] };
}

const validAccepts = (list) => list.filter((a) => a.state === "valid");

// basisOf(list) -> the completion_basis the valid accepts stand for, or null when none is left.
function basisOf(list) {
  const kind = ["block", "auto", "unrunnable", "proof"].find((k) => validAccepts(list).some((a) => a.kind === k));
  return kind === undefined ? null : KIND_BASIS[kind];
}

const failureAccept = (fields) => ({ ...EMPTY, state: "valid", ...fields });

// unrunnableAccepts(state, {...}) -> one accept per open shortage. A shortage without a path is bound to its
// own part, so it never reaches a later one.
function unrunnableAccepts(state, { reason, runtimes, atPart }) {
  const one = (fields) => ({ ...EMPTY, kind: "unrunnable", state: "valid", reason, ...fields });
  const listed = [...state.unrunnable].flatMap(([path, u]) => u.missing.map((missing) => one({ path, missing, at_part: atPart })));
  return listed.concat(state.blind.map((b) => one({ path: null, missing: runtimes || "unknown", count: b.count, at_part: b.seq })));
}

// An accept reaches runs only: the seq of an unrun element is never its at_part (#3331).
const lastSeq = (parts) => runsOf(parts).reduce((n, e) => Math.max(n, Number.isInteger(e.seq) ? e.seq : 0), 0);

// --- BEGIN temporary: per-run accept annotations → failure_accepts migration added 2026-12-31 ---
// deletion-condition: no live session holds a run_tests completed before #3115
// The parts such an accept was given for: before #3115 only those of the last input_version were merged, and a
// null one stood alone.
function legacyWindow(parts) {
  const last = parts[parts.length - 1];
  if (last === undefined || typeof last.input_version !== "string") return parts.slice(-1);
  return parts.filter((e) => e.input_version === last.input_version);
}

function legacyAccepts(entry, parts) {
  if (entry.status !== "complete" || !ACCEPT_BASES.includes(entry.completion_basis)) return [];
  const atPart = lastSeq(parts);
  const reason = entry.unrunnable_accept_reason || null;
  if (entry.completion_basis === UNRUNNABLE_ACCEPT_BASIS) {
    const runtimes = entry.unrunnable_runtimes || null;
    const list = unrunnableAccepts(openState(legacyWindow(parts), []), { reason, runtimes, atPart });
    return list.length > 0 ? list : [{
      ...EMPTY, kind: "unrunnable", state: "valid", path: null, missing: runtimes || "unknown", reason,
      count: Number.isInteger(entry.unrunnable_count) ? entry.unrunnable_count : 0, at_part: atPart,
    }];
  }
  const rows = isObject(entry.baseline_classification) ? entry.baseline_classification.entries : null;
  const blocks = Array.isArray(entry.baseline_block_accept) ? entry.baseline_block_accept.filter(isObject).map((r) => r.path) : [];
  if (!Array.isArray(rows) || !rows.every(isObject)) return [];
  const exits = isObject(entry.failing_test_exits) ? entry.failing_test_exits : {};
  const list = rows.map((e) => {
    const kind = blocks.includes(e.path) ? "block" : PROVEN_CLASSES.includes(e.class) ? "proof" : "auto";
    return failureAccept({
      path: e.path, kind, class: e.class, detail: e.detail || null, exit: Number.isInteger(exits[e.path]) ? exits[e.path] : null,
      new_lines: isNewLines(e.new_lines) ? e.new_lines : [], base_observation: e.base_observation || null, scope: e.scope || null,
      digest: e.scope_digest || null, reason: kind === "block" ? reason : null, note: entry.baseline_note || null, at_part: atPart,
    });
  });
  return list.every(isAccept) ? list : [];
}
// --- END temporary: per-run accept annotations → failure_accepts migration ---

// currentAccepts(entry) -> readAccepts, with a completion recorded in the per-run form converted.
function currentAccepts(entry) {
  const got = readAccepts(entry);
  if (got.present || !entry) return got;
  const parts = Array.isArray(entry.run_parts) ? runsOf(entry.run_parts.filter(isObject)) : [];
  return { ...got, list: legacyAccepts(entry, parts) };
}

function afterFailure(a, element) {
  if (element.failing.includes(a.path)) return [{ ...a, state: "recheck" }];
  const ended = isRebuild(element) || (element.passed || []).includes(a.path) || element.absent.includes(a.path);
  return ended ? [] : [a];
}

function holdsShortage(state, a) {
  if (a.path === null) return state.blind.some((b) => b.seq === a.at_part);
  return state.unrunnable.has(a.path);
}

function afterUnrunnable(a, element, before, after) {
  const again = (element.unrunnable_tests || []).filter((u) => u.path === a.path);
  if (again.length > 0) return again.some((u) => u.missing === a.missing) ? [{ ...a, at_part: element.seq }] : [];
  const closed = holdsShortage(before, a) && !holdsShortage(after, a);
  return isRebuild(element) || closed ? [] : [a];
}

// nextAccepts(list, { element, before, after }) -> the accepts once the run `element` is recorded. before and
// after: the open state around it with no accept applied. A late run only re-opens a failure it saw again.
function nextAccepts(list, { element, before, after }) {
  if (element.late === true) {
    return list.map((a) => (a.kind !== "unrunnable" && element.failing.includes(a.path) ? { ...a, state: "recheck" } : a));
  }
  return list.flatMap((a) => (a.kind === "unrunnable" ? afterUnrunnable(a, element, before, after) : afterFailure(a, element)));
}

module.exports = {
  ACCEPT_BASES, readAccepts, currentAccepts, validAccepts, basisOf, failureAccept, unrunnableAccepts, nextAccepts, lastSeq,
};
