"use strict";
// bin/lib/review-baseline/records.js — the per-session control files beside the baseline ref:
// <format>-review-sent.json (what one round sent) and <format>-review-dropped.json (paths not sent).
const fs = require("fs");
const path = require("path");
const { controlPath } = require("../../../hooks/workflow-state/state-io/control-dir");
const { resolveFirstSid } = require("../../../hooks/workflow-state/state-ancestry");

const FORMAT_RE = /^[a-z0-9][a-z0-9-]*$/;
const RESET_ORIGIN = "workflow-init-downstream-reset";

function assertFormat(format) {
  if (typeof format !== "string" || !FORMAT_RE.test(format)) throw new Error(`review-baseline: invalid format ${JSON.stringify(format)}`);
}

// Named after first_session_id, like the baseline ref and the round rows: in a session-downstream the
// input assembler and the gate hold the CC session id while the loop holds the plan-artifact prefix.
const SENT_SUFFIX = "-review-sent.json";
const sentPath = (sid, format, opts) => controlPath(resolveFirstSid(sid), `${format}${SENT_SUFFIX}`, opts);
const droppedPath = (sid, format, opts) => controlPath(resolveFirstSid(sid), `${format}-review-dropped.json`, opts);

function writeJson(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(body, null, 2) + "\n");
  fs.renameSync(tmp, file);
}

// readSent(sid, format) -> {entries, modes, dropped, withheld, base_tree, head} or null when absent; throws on a torn
// file. must_read (the paths listed for the reviewer to read itself) is there only when it names some, partial
// only for a cut-off input, scope and bases ({path: oid|"-"}, what each listed path is diffed against) only for a
// test review. A record older than the latest downstream reset is of a discarded round: null.
function readSent(sid, format) {
  assertFormat(format);
  const file = sentPath(sid, format);
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
    if (beforeReset(sid, file)) return null;
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  const j = JSON.parse(text);
  if (!j || typeof j !== "object" || !j.entries || typeof j.entries !== "object") throw new Error("review-baseline: the sent record has no entries");
  return {
    entries: j.entries,
    modes: j.modes && typeof j.modes === "object" ? j.modes : {},
    dropped: Array.isArray(j.dropped) ? j.dropped : [],
    withheld: Array.isArray(j.withheld) ? j.withheld : [],
    base_tree: typeof j.base_tree === "string" && j.base_tree ? j.base_tree : null,
    head: typeof j.head === "string" && j.head ? j.head : null,
    ...(Array.isArray(j.must_read) && j.must_read.length ? { must_read: j.must_read } : {}),
    ...(j.partial === true ? { partial: true } : {}),
    ...(["full", "delta"].includes(j.scope) ? { scope: j.scope } : {}),
    ...(j.bases && typeof j.bases === "object" ? { bases: j.bases } : {}),
  };
}

function writeSent(sid, format, sent) {
  assertFormat(format);
  writeJson(sentPath(sid, format, { forWrite: true }), Object.assign({ dropped: [], withheld: [], base_tree: null, head: null }, sent));
}

// clearAllSent(sid) — remove the sent record of every format of the session chain.
function clearAllSent(sid) {
  const dir = path.dirname(sentPath(sid, "any"));
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { if (e.code !== "ENOENT") throw e; }
  for (const n of names) if (n.endsWith(SENT_SUFFIX)) fs.rmSync(path.join(dir, n), { force: true });
}

// resetCutoffMs(sid) -> ms of the latest downstream reset in the session, or null.
function resetCutoffMs(sid) {
  let events = [];
  try { events = require("../../../hooks/workflow-state/state-io").readState(sid).events || []; } catch (_) { return null; }
  let at = null;
  for (const e of events) {
    if (e && e.origin === RESET_ORIGIN && typeof e.at === "string") {
      const ms = Date.parse(e.at);
      if (Number.isFinite(ms) && (at === null || ms > at)) at = ms;
    }
  }
  return at;
}

// beforeReset(sid, file) — whether <file> was last written before the latest downstream reset. Throws on a stat failure.
function beforeReset(sid, file) {
  const cutoff = resetCutoffMs(sid);
  return cutoff !== null && fs.statSync(file).mtimeMs < cutoff;
}

// unreadableDropped(sid, file) — a torn record older than the latest downstream reset is discarded by it,
// like the recorded version: otherwise the recovery the error message names would never clear it.
function unreadableDropped(sid, file) {
  try {
    if (beforeReset(sid, file)) return { state: "none", record: null };
  } catch (_) { /* stat failure: stays unreadable */ }
  return { state: "unreadable", record: null };
}

// readDropped(sid, format) -> {state: "none"|"pending"|"accepted"|"unreadable", record}.
function readDropped(sid, format) {
  assertFormat(format);
  const file = droppedPath(sid, format);
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch (e) {
    if (e.code === "ENOENT") return { state: "none", record: null };
    return unreadableDropped(sid, file);
  }
  let j;
  try { j = JSON.parse(text); } catch (_) { return unreadableDropped(sid, file); }
  if (!j || typeof j !== "object" || !Array.isArray(j.paths)) return unreadableDropped(sid, file);
  if (j.paths.length === 0) return { state: "none", record: j };
  return { state: j.accepted_at ? "accepted" : "pending", record: j };
}

// over_limit marks a record no rerun can send (the input itself is over the limit).
function writeDropped(sid, format, { paths, round, scope, over_limit }) {
  writeJson(droppedPath(sid, format, { forWrite: true }), {
    paths: Array.from(new Set(paths)).sort(), round: round || null, scope: scope || null,
    ...(over_limit === true ? { over_limit: true } : {}),
    at: new Date().toISOString(), accepted_at: null, accept_reason: null,
  });
}

// acceptDropped(sid, format, reason) -> true when a pending record was marked accepted.
function acceptDropped(sid, format, reason) {
  const d = readDropped(sid, format);
  if (d.state !== "pending") return false;
  writeJson(droppedPath(sid, format, { forWrite: true }),
    Object.assign({}, d.record, { accepted_at: new Date().toISOString(), accept_reason: String(reason || "") }));
  return true;
}

function clearDropped(sid, format) {
  assertFormat(format);
  fs.rmSync(droppedPath(sid, format, { forWrite: true }), { force: true });
}

// settleDropped(sid, format, sent, meta) — paths the round sent leave the record; the round's own
// dropped paths join it. An accepted record is replaced only when new paths are dropped.
// meta.unsendable: paths no rerun can send; a record that holds nothing else is over_limit.
function settleDropped(sid, format, sent, { unsendable = [], ...meta } = {}) {
  const prior = readDropped(sid, format);
  const sentNow = new Set(Object.keys(sent.entries).filter((p) => !sent.dropped.includes(p)));
  const carried = prior.record && prior.state === "pending" ? prior.record.paths.filter((p) => !sentNow.has(p)) : [];
  const paths = carried.concat(sent.dropped);
  if (paths.length === 0) {
    if (prior.state === "pending" || prior.state === "accepted") clearDropped(sid, format);
    return;
  }
  const allUnsendable = paths.every((p) => unsendable.includes(p));
  writeDropped(sid, format, { paths, ...meta, ...(allUnsendable ? { over_limit: true } : {}) });
}

module.exports = {
  FORMAT_RE, assertFormat, resetCutoffMs, sentPath, droppedPath, readSent, writeSent, clearAllSent,
  readDropped, writeDropped, acceptDropped, clearDropped, settleDropped,
};
