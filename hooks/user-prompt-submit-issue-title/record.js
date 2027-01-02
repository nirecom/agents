"use strict";
// The chain record <WORKFLOW_STATE_DIR>/<first_sid>.control/issue-title.json:
// {v:1, last_emitted, titles:{<key>:{title}}, failures:{<key>:{attempts,last_failed_at}}, manual?, home?, level?, adopted?}
// (manual: ./custom-title.js; home: hooks/lib/home-repo.js homeRepoCached; level: ./level.js; adopted: ./title-judge.js).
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
  if (body.adopted === true) rec.adopted = true;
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

const isTrue = (v) => v === true;
const isText = (v) => typeof v === "string" && v !== "";
const isTime = (v) => Number.isFinite(v);
// OWN_OPTIONAL (#3326), times in ms: started_at (the hook's first run here), emitted_at (the last emit), adopted
// (last_emitted is a title the LLM gave), user_base (the user's name and the display the hook last gave from it),
// replaced / replaced_turns (the transcript's title and its turns at the last emit), launch_name (--name),
// copy_pending (a /clear copy not seen yet), noted_name (the last name of a note), summary_noted_at (the one summary
// note), rejected_at (the refused run a note was given for).
// #3396: given (a recorded name and who asked for it; run_at ties it to one tool run), pending_seen / pending_out /
// pending_done (the id of the record compared with the runs / a name was given from / finished; ./pending-name.js),
// spawn_name (the start name of bin/wf-spawn or bin/pm-spawn).
// composed: the names the hook composed and gave here, newest last (./composed-names.js).
const isGiven = (v) => Boolean(isMap(v)) && isText(v.name) && typeof v.asked === "boolean" && isTime(v.at) && (v.run_at === undefined || isTime(v.run_at));
const OWN_OPTIONAL = {
  started_at: isTime,
  emitted_at: isTime,
  adopted: isTrue,
  user_base: (v) => Boolean(isMap(v)) && isText(v.name) && isText(v.shown),
  replaced: isText,
  replaced_turns: (v) => Number.isInteger(v),
  launch_name: isText,
  copy_pending: isTrue,
  noted_name: isText,
  summary_noted_at: isTime,
  rejected_at: isTime,
  given: isGiven,
  pending_seen: isText,
  pending_out: isText,
  pending_done: isText,
  spawn_name: isText,
  composed: (v) => Array.isArray(v) && v.every(isText),
};
// These alone say nothing about a name.
const NAMELESS = ["started_at", "pending_seen"];
const optionalOf = (o) => Object.fromEntries(Object.keys(OWN_OPTIONAL).filter((k) => OWN_OPTIONAL[k](o[k])).map((k) => [k, o[k]]));

// readOwn(sid) -> {exists, last_emitted, copied, retired_done, …OWN_OPTIONAL} of the own record; absent or malformed
// reads as {exists:false} with the defaults, a field of the wrong type takes its default, an optional one is left out.
// A record of nothing but NAMELESS fields reads as {exists:false} too.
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
  const optional = optionalOf(body);
  const own = {
    last_emitted: typeof body.last_emitted === "string" ? body.last_emitted : null,
    copied: typeof body.copied === "string" ? body.copied : null,
    retired_done: body.retired_done === true,
  };
  const keys = Object.keys(optional);
  const nameless = keys.includes("started_at") && keys.every((k) => NAMELESS.includes(k)) && own.last_emitted === null && own.copied === null && !own.retired_done;
  return { exists: !nameless, ...own, ...optional };
}

// writeOwn(sid, own) -> true when the own record was published.
function writeOwn(sid, own) {
  const o = own || {};
  return publish(sid, OWN_FILE, {
    v: 1, last_emitted: o.last_emitted ?? null, copied: o.copied ?? null, retired_done: o.retired_done === true, ...optionalOf(o),
  });
}

module.exports = { RECORD_FILE, OWN_FILE, KEEP, recordSid, readRecord, writeRecord, readOwn, writeOwn, setNewest, publish };
