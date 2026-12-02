"use strict";

// Comma-separated ref lists for annotate / dispose / unrescope of bin/worktree-notes-triage.js (#3198).
// All or nothing: every ref is resolved and checked before any write; one failing ref writes nothing
// (exit 1, each failing ref on stderr). Passing refs are marked in place and written once; an entry
// that already carries the same mark is a no-op, so an interrupted pass can be re-run.
// io carries the CLI's readNotes / write / err.

const path = require("path");
const {
  markEntryPromoted, markEntryDisposed, markEntryUnrescoped, PROMOTED_MARKER_RE,
} = require("../../hooks/lib/worktree-notes-sections");
const { findingKey } = require("../../hooks/lib/finding-approval");
const { fixedEvidence, defaultGitRunner } = require("../lib/fixed-evidence");
const { triageEntries, isTerminal } = require("./groups");

const BATCH_VERBS = Object.freeze(["annotate", "dispose", "unrescope"]);
const DISPOSE_KINDS = Object.freeze(["fixed", "discard"]);

const isBatchRef = (ref) => String(ref || "").includes(",");

// { entry } or { reason } for one ref.
function resolveRef(text, entries, ref) {
  let lineNumber;
  if (/^\d+$/.test(ref) && parseInt(ref, 10) >= 1) {
    lineNumber = parseInt(ref, 10);
  } else {
    const m = /^key=([0-9a-f]{8})$/.exec(ref);
    if (m === null) return { reason: "ref must be a line number or key=<8 lowercase hex>" };
    const hits = entries.filter((e) => findingKey(e.section, e.body) === m[1]);
    if (hits.length !== 1) return { reason: `matches ${hits.length} entries` };
    lineNumber = hits[0].lineNumber;
  }
  const entry = entries.find((e) => e.lineNumber === lineNumber);
  if (!entry) return { reason: `line ${lineNumber} is not a triage entry` };
  return { entry, line: text.split(/\r?\n/)[lineNumber - 1] || "" };
}

// Per verb: "skip" (already marked), "mark", or { reason } for a refused entry.
const CHECKS = {
  annotate(t, issue) {
    const m = PROMOTED_MARKER_RE.exec(t.line);
    if (m === null) return "mark";
    return m[1] === String(issue) ? "skip" : { reason: `already promoted as #${m[1]}` };
  },
  dispose(t, kind, notesPath) {
    if (isTerminal(t.entry)) return "skip";
    if (kind === "fixed" && t.entry.prScope === "this-pr") {
      const ev = fixedEvidence(t.entry, defaultGitRunner(path.dirname(notesPath)));
      if (!ev.ok) return { reason: `fixed-unverified: ${ev.reason}${ev.path ? ` ${ev.path}` : ""}` };
    }
    return "mark";
  },
  unrescope(t) {
    return t.entry.rescopedFrom === "this-pr" ? "mark" : { reason: "never rescoped from this-pr" };
  },
};

const MARKS = {
  annotate: (text, n, issue) => markEntryPromoted(text, n, parseInt(issue, 10)),
  dispose: (text, n, kind) => markEntryDisposed(text, n, kind),
  unrescope: (text, n) => markEntryUnrescoped(text, n),
};

function badArg(verb, arg) {
  if (verb === "annotate" && (!/^\d+$/.test(String(arg || "")) || parseInt(arg, 10) < 1)) {
    return `issueNumber must be a positive integer, got: ${arg}`;
  }
  if (verb === "dispose" && !DISPOSE_KINDS.includes(arg)) return `dispose kind must be one of ${DISPOSE_KINDS.join("|")}, got: ${arg}`;
  return null;
}

function runBatch(io, verb, rawPath, refList, arg) {
  const bad = badArg(verb, arg);
  if (bad) {
    io.err(bad);
    return 1;
  }
  const notes = io.readNotes(rawPath);
  if (!notes) return 1;
  const entries = triageEntries(notes.text);
  const refs = String(refList).split(",");
  const failed = [];
  const toMark = [];
  for (const ref of refs) {
    const t = resolveRef(notes.text, entries, ref);
    const verdict = t.reason ? t : CHECKS[verb](t, arg, notes.resolved);
    if (verdict === "mark") {
      if (!toMark.includes(t.entry.lineNumber)) toMark.push(t.entry.lineNumber);
    } else if (verdict !== "skip") {
      failed.push(`${JSON.stringify(ref)}: ${verdict.reason}`);
    }
  }
  if (failed.length > 0) {
    for (const f of failed) io.err(`${verb} refused for ref ${f}`);
    io.err(`${failed.length} of ${refs.length} refs failed; nothing written`);
    return 1;
  }
  if (toMark.length === 0) return 0;
  let text = notes.text;
  for (const n of toMark) text = MARKS[verb](text, n, arg);
  return io.write(notes.resolved, text) ? 0 : 1;
}

module.exports = { BATCH_VERBS, isBatchRef, runBatch };
