"use strict";
// A name recorded for the hook to give (#3396): <WORKFLOW_STATE_DIR>/<sid>.control/issue-title-pending.json
// {id, name, asked, at, kind: "summary" | "resume" | "noted"}, one per session. Only bin/record-session-title and
// bin/resume-session-detect write it. The hook only reads it and keeps the ids it dealt with in its own record
// (./record.js: pending_seen, pending_out, pending_done), so a record written while the hook runs is not lost.
// A finished id is "pending_done"; a name given is not yet finished, since the output may never have arrived.

const fs = require("fs");
const crypto = require("crypto");
const SN = require("../lib/session-name");
const { classifyTypedSlashCommand } = require("../lib/typed-slash-command");
const { withStateLock } = require("../lib/supervisor-state-writer/lock");
const { controlPath } = require("../workflow-state/state-io/control-dir");
const TJ = require("./title-judge");
const { looksSecret } = require("./title-check");
const { readOwn, publish } = require("./record");
const { putBack, NAME_FIELDS } = require("./publish-name");
const { emptyLog } = require("./rename-log");
const { parts, stripWait } = require("./wait-name");

const PENDING_FILE = "issue-title-pending.json";
const KINDS = ["summary", "resume", "noted"];

const isText = (v) => typeof v === "string" && v !== "";
const isPending = (v) => Boolean(v) && typeof v === "object" && isText(v.id) && isText(v.name) && typeof v.asked === "boolean" && Number.isFinite(v.at) && KINDS.includes(v.kind);

// readPending(sid) -> the record, or null when there is none or it is malformed.
function readPending(sid) {
  try {
    const body = JSON.parse(fs.readFileSync(controlPath(sid, PENDING_FILE), "utf8"));
    return isPending(body) ? body : null;
  } catch {
    return null;
  }
}

// recordPending(sid, {name, asked, kind}) -> "recorded" | "kept" | "failed". An unfinished resume is kept against a
// summary, a noted name and the same resume again: `--from` may run twice, and its second tool call would read as the
// user's own.
function recordPending(sid, { name, asked, kind }) {
  try {
    const file = controlPath(sid, PENDING_FILE, { forWrite: true });
    const result = withStateLock(file, () => {
      const old = readPending(sid);
      const waiting = old && old.kind === "resume" && readOwn(sid).pending_done !== old.id;
      if (waiting && (kind !== "resume" || (old.name === name && old.asked === asked))) return "kept";
      const body = { id: crypto.randomUUID(), name, asked, at: Date.now(), kind };
      return publish(sid, PENDING_FILE, body) ? "recorded" : "failed";
    });
    return result || "failed";
  } catch {
    return "failed";
  }
}

// bindRun(own, seen, pend) — ties pend to the first run of its name after it, of a tool that cannot tell who asked. Only
// the first prompt after the record looks: a run of a later turn is the user's, though the name is the same.
function bindRun(own, seen, pend) {
  if (!pend || own.pending_seen === pend.id) return;
  own.pending_seen = pend.id;
  const run = seen.renames.done.find((d) => d.asked === null && d.name === pend.name && d.at > pend.at);
  if (!run) return;
  own.given = { name: pend.name, asked: pend.asked, at: pend.at, run_at: run.at };
  own.pending_done = pend.id;
}

const arrived = ({ own, seen }, pend) => own.pending_out === pend.id && seen.title !== null && seen.title === own.last_emitted && !TJ.isReplaced({ own, seen });

// showsWork(own) -> whether the hook's own last name is one of an issue or a PM. A session whose issue is only typed
// (/wf-init #N) has target kind "none" again on the next prompt.
function showsWork(own) {
  if (own.last_emitted === null || own.adopted) return false;
  const name = stripWait(own.last_emitted);
  return SN.parseHead(name) !== null || parts(name).refs.length > 0;
}

// isStale(o, pend, prompt, target) -> whether the name must not be given any more: the title is the user's by now, or
// another name goes first. Judged on copies, since judge() writes to the records.
function isStale(o, pend, prompt, target) {
  if (classifyTypedSlashCommand(prompt, ["rename"]).status === "hit") return true;
  if (pend.kind === "noted" && pend.name !== o.own.last_emitted) return true;
  if (pend.kind === "summary" && (target.kind !== "none" || showsWork(o.own))) return true;
  if (pend.kind !== "noted" && !pend.asked && looksSecret(pend.name)) return true;
  const copy = { ...o, own: structuredClone(o.own), rec: structuredClone(o.rec) };
  return TJ.judge(copy, null).kind === "user" && !TJ.isReplaced(o);
}

// usePending(o, pend, {prompt, target, waiting}) -> null when pend is finished, else {settle}, with o changed to show
// pend.name as the title for the rest of this prompt.
// settle(name, judged) -> {name, asIs, adopted, userBase} for publishName, or null when nothing is to be given: no name
// (the records go back, pend stays for a later prompt), or one that already is the title.
function usePending(o, pend, { prompt, target, waiting }) {
  const { own, rec, seen: real } = o;
  if (own.pending_done === pend.id) return null;
  if (arrived(o, pend) || isStale(o, pend, prompt, target)) {
    own.pending_done = pend.id;
    return null;
  }
  const before = { own: structuredClone(own), rec: structuredClone(rec) };
  if (pend.kind !== "noted") own.given = { name: pend.name, asked: pend.asked, at: pend.at };
  if (real.title === pend.name) {
    own.pending_done = pend.id;
    own.copied = null;
    delete own.copy_pending;
    o.copied = false;
    return null;
  }
  // Without a wait now, an old base would be restored over the pending name.
  if (pend.kind !== "noted" && !waiting) delete rec.wait_base;
  Object.assign(o, { seen: { title: pend.name, renames: emptyLog() }, copied: false });

  const settle = (name, judged) => {
    if (!name || name === real.title) {
      putBack(own, before.own, new Set([...Object.keys(own), ...Object.keys(before.own)]));
      putBack(rec, before.rec, NAME_FIELDS);
      if (!name) return null;
      TJ.takeIn(own, rec, name, false);
      delete own.given;
      own.copied = null;
      if (o.userBase) own.user_base = { name: o.userBase, shown: name };
      own.pending_done = pend.id;
      return null;
    }
    const asIs = name === pend.name;
    const base = before.own.user_base;
    if (pend.kind !== "noted") return { name, asIs, adopted: asIs && (judged.kind === "user" || judged.adopted === true), userBase: o.userBase };
    return { name, asIs, adopted: asIs && before.own.adopted === true, userBase: o.userBase || (asIs && base && base.shown === name ? base.name : null) };
  };
  return { settle };
}

module.exports = { PENDING_FILE, readPending, recordPending, bindRun, usePending };
