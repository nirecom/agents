"use strict";
// hooks/lib/verbatim-display/registry.js — the bodies a CLI wrote for the user, one file per kind (#3382):
// <control dir>/verbatim-display-<kind>.json = {draft, entries: [{id, body, registered_at, shown_at}]}.
// Every write is an atomic replacement made inside the session's state lock.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const controlDir = require("../../workflow-state/state-io/control-dir");

const KIND_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FILE_RE = /^verbatim-display-(.+)\.json$/;
const REPORT_KIND = "final-report";
const FINDINGS_KIND = "session-close-findings";

const isObj = (x) => Boolean(x) && typeof x === "object" && !Array.isArray(x);
const isDraft = (d) => isObj(d) && typeof d.id === "string" && Array.isArray(d.segments) && isObj(d.received);
const isEntry = (e) => isObj(e) && typeof e.body === "string" && Number.isFinite(Date.parse(e.registered_at));

function fileName(kind) {
  if (typeof kind !== "string" || !KIND_RE.test(kind)) throw new Error(`verbatim-display: invalid kind: ${JSON.stringify(kind)}`);
  return `verbatim-display-${kind}.json`;
}

// readRegistry(sid, kind) -> {state: "none" | "unreadable" | "ok", draft, entries, error}. Never throws.
function readRegistry(sid, kind) {
  const empty = { draft: null, entries: [], error: null };
  try {
    const reg = JSON.parse(fs.readFileSync(controlDir.controlPath(sid, fileName(kind)), "utf8"));
    if (!isObj(reg) || !Array.isArray(reg.entries) || !reg.entries.every(isEntry)) throw new Error("not a registration file");
    return { state: "ok", draft: isDraft(reg.draft) ? reg.draft : null, entries: reg.entries, error: null };
  } catch (e) {
    if (e && e.code === "ENOENT") return { state: "none", ...empty };
    controlDir.diagnoseControlMigration(e, "verbatim-display");
    return { state: "unreadable", ...empty, error: e };
  }
}

function replaceFile(file, text) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmp, text);
    require("../../workflow-state/state-io/rename-retry").renameWithRetry(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch (_) { /* never written */ }
    throw e;
  }
}

// updateRegistry(sid, kind, fn): fn(registry) -> {draft, entries} to write, or null to write nothing. Throws when the write fails.
function updateRegistry(sid, kind, fn) {
  return require("../../workflow-state/state-io/state-lock").withStateLock(sid, () => {
    const next = fn(readRegistry(sid, kind));
    if (!next) return;
    const file = controlDir.controlPath(sid, fileName(kind), { forWrite: true });
    replaceFile(file, JSON.stringify({ draft: next.draft || null, entries: next.entries }, null, 2) + "\n");
  });
}

function newEntry(kind, body) {
  const at = new Date().toISOString();
  const id = crypto.createHash("sha256").update(`${kind}\n${body}\n${at}`).digest("hex").slice(0, 16);
  return { id, body, registered_at: at, shown_at: null };
}

// withEntry(entries, kind, body) -> entries with body registered: the unshown ones give way to it, the shown ones stay.
const withEntry = (entries, kind, body) => entries.filter((e) => e.shown_at).concat(newEntry(kind, body));

function markShown(sid, kind, id) {
  updateRegistry(sid, kind, (reg) => {
    const hit = reg.entries.find((e) => e.id === id && !e.shown_at);
    if (reg.state !== "ok" || !hit) return null;
    hit.shown_at = new Date().toISOString();
    return reg;
  });
}

// registeredKinds(sid) -> every kind with a file in the session's control dir, known to this repository or not.
function registeredKinds(sid) {
  try {
    return fs.readdirSync(controlDir.sessionControlDir(sid)).map((n) => (FILE_RE.exec(path.basename(n)) || [])[1])
      .filter((k) => k && KIND_RE.test(k)).sort();
  } catch (e) {
    controlDir.diagnoseControlMigration(e, "verbatim-display");
    return [];
  }
}

module.exports = { REPORT_KIND, FINDINGS_KIND, KIND_RE, readRegistry, updateRegistry, withEntry, markShown, registeredKinds };
