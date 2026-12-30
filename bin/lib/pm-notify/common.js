"use strict";
// Shared parts of bin/pm-notify (#2942, #3205): flags, the calling session, issue refs, the owner lookup, and the
// notifications kept in the workflow state: pm_notifications [{id, point, issue, at, from_session, result,
// reason?, to_pm_id?, pm_id?, session?, box?, pr?, summary?}] and pm_owner_records {refKey: {pm_id|null, at}} (the first owner
// answer of each issue, which detach and next compare with the current one). PMs are compared by PM id.
// result: pending | sending (handed out by next) | ack | mailbox | unassigned | undelivered | dropped.

const crypto = require("crypto");
const path = require("path");
const HOOKS = path.join(__dirname, "..", "..", "..", "hooks");
const io = require(path.join(HOOKS, "workflow-state", "state-io"));
const S = require(path.join(HOOKS, "pm-session", "schema"));
const scan = require(path.join(HOOKS, "pm-session", "scan"));
const W = require(path.join(HOOKS, "pm-session", "writer-common"));
const { parseIssueToken, parseIssueFlagValue } = require(path.join(HOOKS, "lib", "parse-closes-issues"));
const links = require("../forge-issue-links");
const { resolveOwnersBatch } = require("../pm-state/owner");

const OWNER_TIMEOUT_MS = 2000;
const OPEN_RESULTS = ["pending", "undelivered", "sending"];

class Exit extends Error {
  constructor(code, msg, lines) { super(msg); this.code = code; this.lines = lines || []; }
}
const fail = (code, msg, lines) => { throw new Exit(code, msg, lines); };
const isObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

// parseFlags(argv, valued, bare?) -> {name: value | true}; anything else is a usage error (exit 2).
function parseFlags(argv, valued, bare) {
  const flags = bare || [];
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i]);
    const name = a.replace(/^--/, "");
    if (a.startsWith("--") && flags.includes(name)) { o[name] = true; continue; }
    if (!a.startsWith("--") || !valued.includes(name) || argv[i + 1] === undefined) fail(2, `unexpected argument: ${a}`, ["REASON=usage"]);
    o[name] = String(argv[++i]);
  }
  return o;
}

function sessionOf() {
  const { resolveSessionId } = require(path.join(HOOKS, "workflow-state", "session-id"));
  const sid = resolveSessionId();
  if (typeof sid !== "string" || !io.SESSION_ID_VALID_RE.test(sid)) fail(2, "the calling session id is unknown (CLAUDE_CODE_SESSION_ID)", ["REASON=no-session"]);
  return sid;
}

let home;
function homeRepo() {
  if (home === undefined) {
    try { const r = links.resolveOwnerRepoFromOrigin(); home = r && r.ok ? r.ownerRepo : null; } catch (_) { home = null; }
  }
  return home;
}

// refOf(token) -> {number, repo:"owner/repo"} of a ref given on the command line (W.normalizeRef).
function refOf(token) {
  const ref = parseIssueFlagValue(String(token || ""));
  if (!ref) fail(2, `not an issue ref: ${token}`, ["REASON=usage"]);
  try { return W.normalizeRef(ref, homeRepo()); } catch (e) {
    if (e instanceof W.Refusal) fail(1, e.message, ["REASON=repo-unresolved"]);
    throw e;
  }
}

// refOfIssue(issue) -> the ref of a stored "owner/repo#N", or null.
function refOfIssue(issue) {
  const r = parseIssueToken(String(issue || ""));
  return r && r.repo && r.repo.includes("/") ? r : null;
}
const issueOf = (ref) => `${ref.repo}#${ref.number}`;
const keyOf = (ref) => links.refKey(ref.repo, ref.number);

const reportOf = (v) => (v && !Array.isArray(v) && Array.isArray(v.entries) && Array.isArray(v.unreadable) ? v : null);

// ownersOf(refs, timeoutMs?, report?, {spawnSync?}?) -> resolveOwnersBatch's answer: {ok:true, answers} from one
// batched lookup, or {ok:false, reason} when it failed as a whole; a throw is the whole failure owner-error.
// report is scan.listPmFilesReport()'s answer; an entries array (older callers) makes the lookup read it again.
function ownersOf(refs, timeoutMs, report, opts) {
  const spawnSync = opts && typeof opts.spawnSync === "function" ? opts.spawnSync : undefined;
  try {
    return resolveOwnersBatch(refs, { scan, report: reportOf(report) || undefined, homeRepo: homeRepo(), timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : OWNER_TIMEOUT_MS, spawnSync });
  } catch {
    return { ok: false, reason: "owner-error" };
  }
}

// ownerOf(ref, timeoutMs?, report?, opts?) -> the one-ref ownersOf: its answer, or the whole failure {ok:false, reason}.
function ownerOf(ref, timeoutMs, report, opts) {
  const b = module.exports.ownersOf([ref], timeoutMs, report, opts);
  return b && b.ok ? b.answers[0] : { ok: false, reason: (b && b.reason) || "no answer" };
}

// trustOf(r) -> r as it is: every one of the four owner answers is final (the PM states are the only record), and
// several holders stay ok:false, so a verb that discards on no-owner never discards on them.
const trustOf = (r) => r;

// decidedOwnersOf(refs, timeoutMs?, report?, opts?) -> {ok:true, answers:[trustOf answer per ref]} | {ok:false, reason}.
function decidedOwnersOf(refs, timeoutMs, report, opts) {
  const b = module.exports.ownersOf(refs, timeoutMs, report, opts); // via exports: callers stub ownersOf there
  if (!b || !b.ok) return { ok: false, reason: (b && b.reason) || "no answer" };
  return { ok: true, answers: refs.map((ref, i) => trustOf(b.answers[i])) };
}

// decidedOwnerOf(ref, timeoutMs?, report?, opts?) -> the one-ref decidedOwnersOf, or its whole failure.
function decidedOwnerOf(ref, timeoutMs, report, opts) {
  const b = decidedOwnersOf([ref], timeoutMs, report, opts);
  return b.ok ? b.answers[0] : { ok: false, reason: b.reason };
}

// pmOfId(id, entries?) -> the current generation of the PM whose PM id is id, or null.
function pmOfId(id, entries) {
  if (typeof id !== "string" || id === "") return null;
  const all = entries || scan.listPmFiles();
  const g = scan.generationOfId(id, all);
  if (g) return g;
  // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
  // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
  const hits = require(path.join(HOOKS, "lib", "temporary-migrations", "pm-id-split", "alias")).lookup(id, all);
  if (hits.length > 0) return scan.currentGenerations(all).get(S.pmKeyOf(hits[0].pm)) || hits[0];
  // --- END temporary: pm.tag → pm.id migration ---
  return null;
}

const str = (v) => (typeof v === "string" && v ? v : null);

// --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
// deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
// An owner with no PM id is a pre-migration PM: it is not "no owner", so nothing is recorded or dropped for it.
const MIGRATION_PENDING = "pm-id-migration-pending";
const unmigratedOwner = (ow) => Boolean(ow) && !str(ow.id);
// --- END temporary: pm.tag → pm.id migration ---

// toOf(note) -> the PM id a note was addressed to when it was kept (to_pm_id), or null (routed by owner).
function toOf(note) {
  if (!note) return null;
  // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
  // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
  if (!str(note.to_pm_id) && str(note.to_tag)) return note.to_tag;
  // --- END temporary: pm.tag → pm.id migration ---
  return str(note.to_pm_id);
}

// addresseeOf(note) -> the PM id a note is for: pm_id once handed out, else toOf(note), or null.
function addresseeOf(note) {
  if (!note) return null;
  // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
  // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
  if (!str(note.pm_id) && str(note.tag)) return note.tag;
  // --- END temporary: pm.tag → pm.id migration ---
  return str(note.pm_id) || toOf(note);
}

// recordedPmOf(v, entries?) -> the PM id an owner record names, null for "no owner", undefined for no record.
function recordedPmOf(v, entries) {
  if (!isObj(v)) return undefined;
  if (Object.prototype.hasOwnProperty.call(v, "pm_id")) return typeof v.pm_id === "string" && v.pm_id ? v.pm_id : null;
  // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
  // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
  if (typeof v.tag === "string" && v.tag) {
    const g = pmOfId(v.tag, entries);
    return g && typeof g.pm.id === "string" ? g.pm.id : v.tag;
  }
  // --- END temporary: pm.tag → pm.id migration ---
  return null;
}

function readNotes(sid) {
  const st = io.readRawState(sid);
  return {
    notes: st && Array.isArray(st.pm_notifications) ? st.pm_notifications : [],
    records: st && isObj(st.pm_owner_records) ? st.pm_owner_records : {},
  };
}

// updateNotes(sid, fn(notes, records)) -> fn's value; fn edits the two in place under the state lock.
function updateNotes(sid, fn) {
  let out;
  io.updateTopLevel(sid, (rec) => {
    const notes = Array.isArray(rec.pm_notifications) ? rec.pm_notifications.slice() : [];
    const records = isObj(rec.pm_owner_records) ? Object.assign({}, rec.pm_owner_records) : {};
    out = fn(notes, records);
    if (notes.length > 0) rec.pm_notifications = notes; else delete rec.pm_notifications;
    if (Object.keys(records).length > 0) rec.pm_owner_records = records; else delete rec.pm_owner_records;
  });
  return out;
}

// patchNote(notes, id, patch) — merges patch into the note with id (no-op when it is gone).
function patchNote(notes, id, patch) {
  const i = notes.findIndex((n) => n && n.id === id);
  if (i >= 0) notes[i] = Object.assign({}, notes[i], patch);
}

function newNote(point, issue, sid, extra) {
  return Object.assign({ id: crypto.randomUUID(), point, issue, at: new Date().toISOString(), from_session: sid, result: "pending" }, extra || {});
}

// prOf(entry) -> the PR a note or mailbox entry carries (pr-state.js parsePr's shape), or null: the PR is unknown.
const prOf = (e) => (isObj(e.pr) && str(e.pr.repo) && Number.isInteger(e.pr.number) ? e.pr : null);
const prText = (pr) => pr.url || `${pr.repo}#${pr.number}`;

// boxEntry(note, reason?) -> the mailbox form of a notification.
function boxEntry(note, reason) {
  const e = { id: note.id, point: note.point, issue: note.issue, from_session: note.from_session || null, at: note.at || null };
  if (prOf(note)) e.pr = note.pr;
  if (str(note.summary)) e.summary = note.summary;
  if (reason) e.reason = reason;
  return e;
}

// messageLines(entry) -> the message text of a note or mailbox entry, the same for a direct send and the inbox.
function messageLines(entry) {
  const pr = prOf(entry);
  const lines = [`${entry.point || "?"} ${entry.issue || "?"}`];
  if (pr) lines.push(`PR: ${prText(pr)}`);
  else if (entry.point === "merge") lines.push("PR 不明、merge 未確認"); // lang-check: ignore -- notification text pinned by tests.
  return lines.concat((str(entry.summary) || "").split("\n").filter(Boolean));
}

module.exports = {
  S, W, HOOKS, scan, io, OWNER_TIMEOUT_MS, OPEN_RESULTS, Exit, fail, isObj, parseFlags, sessionOf, homeRepo, refOf, refOfIssue,
  issueOf, keyOf, ownersOf, ownerOf, trustOf, decidedOwnersOf, decidedOwnerOf, pmOfId, toOf, addresseeOf, recordedPmOf, readNotes, updateNotes, patchNote, newNote, boxEntry,
  prOf, prText, messageLines,
  // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
  // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
  MIGRATION_PENDING, unmigratedOwner,
  // --- END temporary: pm.tag → pm.id migration ---
};
