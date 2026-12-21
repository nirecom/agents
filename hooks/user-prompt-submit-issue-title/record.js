"use strict";
// The chain record <WORKFLOW_STATE_DIR>/<first_sid>.control/issue-title.json:
// {v:1, last_emitted, titles:{<key>:{title}}, failures:{<key>:{attempts,last_failed_at}}, manual?, home?, level?}
// (manual: ./custom-title.js; home: hooks/lib/home-repo.js homeRepoCached; level: ./level.js).
// Where it lives, whether this session may use it, and its read / atomic write.
// The own record <WORKFLOW_STATE_DIR>/<sid>.control/issue-title-own.json (#3283), written only by this session's
// hook: {v:1, last_emitted, copied, retired_done} — the name this session last emitted, the name a /clear copied
// over (until the first emit), and whether a retired name was already given.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const RECORD_FILE = "issue-title.json";
const OWN_FILE = "issue-title-own.json";
const KEEP = 20;

const present = (v) => v != null && v !== "";

// recordSid(sid, state) -> the sid whose control dir holds the record, or null when this
// session is neither a chain downstream nor a confirmed root (SessionStart-created, no ancestry).
function recordSid(sid, state) {
  const { resolveFirstSid, isValidSid } = require("../workflow-state/state-ancestry");
  const first = resolveFirstSid(sid, state);
  if (first !== sid) return isValidSid(first) ? first : null;
  const prev = state.previous_session_ids;
  const hasAncestry = present(state.first_session_id) || (Array.isArray(prev) ? prev.length > 0 : prev != null);
  const ctx = state.session_start_context;
  if (hasAncestry || !ctx || typeof ctx.transcript_path !== "string") return null;
  return sid;
}

function emptyRecord() {
  return { v: 1, last_emitted: null, titles: {}, failures: {} };
}

const isMap = (v) => v && typeof v === "object" && !Array.isArray(v);
const isLevel = (v) => isMap(v) && typeof v.sid === "string" && typeof v.key === "string" && (v.level === "pml1" || v.level === "pml2");

// readRecord(sid) -> the record (empty when absent or malformed); throws when the control dir is unusable.
function readRecord(sid) {
  const { controlPath } = require("../workflow-state/state-io/control-dir");
  const file = controlPath(sid, RECORD_FILE);
  let body;
  try {
    body = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (_) {
    return emptyRecord();
  }
  if (!isMap(body)) return emptyRecord();
  const rec = {
    v: 1,
    last_emitted: typeof body.last_emitted === "string" ? body.last_emitted : null,
    titles: isMap(body.titles) ? body.titles : {},
    failures: isMap(body.failures) ? body.failures : {},
  };
  // A manual or home of the wrong shape is dropped: the next prompt rebuilds it.
  if (require("./custom-title").isManual(body.manual)) rec.manual = body.manual;
  if (require("../lib/home-repo").isHome(body.home)) rec.home = body.home;
  if (isLevel(body.level)) rec.level = body.level;
  for (const k of ["work_user_name", "wait_base"]) if (typeof body[k] === "string") rec[k] = body[k];
  return rec;
}

// setNewest(map, key, value) — re-inserts key as the newest entry and keeps the newest KEEP.
function setNewest(map, key, value) {
  delete map[key];
  map[key] = value;
  const keys = Object.keys(map);
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) delete map[k];
}

// publish(sid, file, body) -> true when body was published as <sid>.control/<file> (temp file + rename).
function publish(sid, file, body) {
  let tmp = null;
  try {
    const { controlPath } = require("../workflow-state/state-io/control-dir");
    const dst = controlPath(sid, file, { forWrite: true });
    tmp = path.join(path.dirname(dst), `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(body) + "\n", { flag: "wx" });
    fs.renameSync(tmp, dst);
    return true;
  } catch (_) {
    if (tmp) { try { fs.unlinkSync(tmp); } catch (_e) { /* best effort */ } }
    return false;
  }
}

// writeRecord(sid, rec) -> true when the record was published.
const writeRecord = (sid, rec) => publish(sid, RECORD_FILE, rec);

// readOwn(sid) -> {exists, last_emitted, copied, retired_done} of the own record; absent or malformed reads as
// {exists:false} with the defaults, and a field of the wrong type takes its default.
function readOwn(sid) {
  const none = { exists: false, last_emitted: null, copied: null, retired_done: false };
  let body;
  try {
    const { controlPath } = require("../workflow-state/state-io/control-dir");
    body = JSON.parse(fs.readFileSync(controlPath(sid, OWN_FILE), "utf8"));
  } catch (_) {
    return none;
  }
  if (!isMap(body)) return none;
  return {
    exists: true,
    last_emitted: typeof body.last_emitted === "string" ? body.last_emitted : null,
    copied: typeof body.copied === "string" ? body.copied : null,
    retired_done: body.retired_done === true,
  };
}

// writeOwn(sid, own) -> true when the own record was published.
function writeOwn(sid, own) {
  const o = own || {};
  return publish(sid, OWN_FILE, { v: 1, last_emitted: o.last_emitted ?? null, copied: o.copied ?? null, retired_done: o.retired_done === true });
}

module.exports = { RECORD_FILE, OWN_FILE, KEEP, recordSid, readRecord, writeRecord, readOwn, writeOwn, setNewest };
