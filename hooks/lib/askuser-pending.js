// hooks/lib/askuser-pending.js
// The pending-entry file an AskUserQuestion PreToolUse hook leaves for its PostToolUse partner, paired
// by tool_use_id: `<state dir>/<sid>.<kind>`, JSON {version:1, session_id, pending:[], records:[]}.
// One file per kind (finding-filing-approval, upstream-b-pending, accept-answer-pending), so no writer
// takes another's entry.
// Every read-modify-write first claims the exact bytes it read with consumeExactFile, then recreates
// the file with exclusive create (wx); a lost claim or EEXIST retries from a fresh read, never overwrites.
"use strict";

const fs = require("fs");
const path = require("path");
const { consumeExactFile } = require("./consume-exact-file");

const MUTATE_ATTEMPTS = 5;
const UPSTREAM_B_PENDING_KIND = "upstream-b-pending";
const ACCEPT_ANSWER_PENDING_KIND = "accept-answer-pending";

function readRaw(file) {
  try { return fs.readFileSync(file, "utf8"); } catch (e) {
    if (e && e.code === "ENOENT") return null;
    throw e;
  }
}

// pendingStore(kind) -> the store of one marker kind.
function pendingStore(kind) {
  function pathFor(sid) {
    const { getSessionStateDir } = require("../workflow-state/state-io/state-root");
    return path.join(getSessionStateDir(sid), `${sid}.${kind}`);
  }

  const emptyFile = (sid) => ({ version: 1, session_id: sid, pending: [], records: [] });

  function parse(raw, sid) {
    let j;
    try { j = JSON.parse(raw); } catch (_e) { return null; }
    if (!j || typeof j !== "object" || Array.isArray(j) || j.version !== 1 || j.session_id !== sid) return null;
    return {
      version: 1,
      session_id: sid,
      pending: Array.isArray(j.pending) ? j.pending : [],
      records: Array.isArray(j.records) ? j.records : [],
    };
  }

  // mutate(sid, fn, { create }): claim -> fn(state) -> recreate with wx. fn returns the new state, or
  // null to leave the file as it is. Returns the written state, or null when nothing was written.
  function mutate(sid, fn, opts) {
    const file = pathFor(sid);
    for (let i = 0; i < MUTATE_ATTEMPTS; i++) {
      const raw = readRaw(file);
      if (raw === null && !(opts && opts.create)) return null;
      const state = raw === null ? emptyFile(sid) : parse(raw, sid);
      if (!state) return null;
      const next = fn(state);
      if (!next) return null;
      if (raw !== null && consumeExactFile(file, raw) !== "consumed") continue;
      if (raw === null) fs.mkdirSync(path.dirname(file), { recursive: true });
      try {
        fs.writeFileSync(file, JSON.stringify(next), { flag: "wx", mode: 0o600 });
        return next;
      } catch (e) {
        if (!e || e.code !== "EEXIST") throw e;
      }
    }
    return null;
  }

  // addPending(sid, entry): one pending entry per tool_use_id (a repeat replaces the earlier one).
  function addPending(sid, entry) {
    return mutate(sid, (s) => {
      s.pending = s.pending.filter((p) => p && p.tool_use_id !== entry.tool_use_id).concat([entry]);
      return s;
    }, { create: true });
  }

  // takePendingAndRecord(sid, toolUseId, decide): take the pending entry out; append decide(pending)'s
  // record when it returns one. Returns the taken entry, or null.
  function takePendingAndRecord(sid, toolUseId, decide) {
    let taken = null;
    mutate(sid, (s) => {
      const p = s.pending.find((x) => x && x.tool_use_id === toolUseId);
      if (!p) return null;
      taken = p;
      s.pending = s.pending.filter((x) => x !== p);
      const rec = decide ? decide(p) : null;
      if (rec) s.records.push(rec);
      return s;
    });
    return taken;
  }

  return { kind, pathFor, emptyFile, parse, readRaw, mutate, addPending, takePendingAndRecord };
}

module.exports = { UPSTREAM_B_PENDING_KIND, ACCEPT_ANSWER_PENDING_KIND, pendingStore, readRaw };
