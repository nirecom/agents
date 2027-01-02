"use strict";
// Whose name the session's title is (#3326): the user's stays, the hook's (or a title the LLM gave unasked) may be
// replaced. The order of the checks in judge() is the design; docs/architecture/cross-session-messaging.md says why.

const SN = require("../lib/session-name");
const { readTitle } = require("./custom-title");
const renameLog = require("./rename-log");
const { refusedAt } = require("./title-check");
const { stripWait } = require("./wait-name");
const { addName, readComposed } = require("./composed-names");
const { SPAWN_NAME_KEY } = require("../../bin/lib/session-spawn/env");

const NONE = Object.freeze({ kind: "none", title: null, base: null });

// suffixSid(name) -> the 8 digits of name's sid suffix, or null.
function suffixSid(name) {
  const m = typeof name === "string" ? SN.SESSION_NAME_SUFFIX_RE.exec(name) : null;
  return m && m[1];
}
const isSidOf = (short, sid) => short !== null && typeof sid === "string" && short === sid.slice(0, 8).toLowerCase();

// sessionTitle(sid) -> {title, renames, path} read from sid's transcript (the recorded path, else located by sid);
// title and path are null when none is readable.
function sessionTitle(sid) {
  const { toWindowsPath } = require("../lib/branch-diff");
  const read = (p) => {
    const rec = {};
    const file = toWindowsPath(p);
    const r = readTitle(rec, file);
    return rec.manual ? { ...r, path: file } : null;
  };
  let state = null;
  try { state = require("../workflow-state/state-io").readRawState(sid); } catch { /* no state: located by sid */ }
  const known = state && state.session_start_context && state.session_start_context.transcript_path;
  const hit = typeof known === "string" && known ? read(known) : null;
  if (hit) return hit;
  let found = null;
  try { found = require("../lib/transcript-reader/locate").locateTranscript({ session_id: sid }); } catch { /* none */ }
  return (found && found.path && read(found.path)) || { title: null, renames: renameLog.emptyLog(), path: null };
}

// isClearCopy(seen, sid, transcriptPath) -> whether the first title seen after a /clear is the clear origin's. While the
// origin's title cannot be read, another session's sid suffix is the only sign of a copy.
function isClearCopy(seen, sid, transcriptPath) {
  if (renameLog.given(seen.renames, seen.title)) return false;
  const { origin } = require("../workflow-state/inheritance/lineage").readClearOrigin(transcriptPath, sid);
  const before = origin ? sessionTitle(origin).title : null;
  const short = suffixSid(seen.title);
  if (seen.title === before || isSidOf(short, origin)) return true;
  return before === null && short !== null && !isSidOf(short, sid);
}

// settleCopy(own, seen, sid, transcriptPath) -> whether the session still shows no title of its own since a /clear.
// own.copy_pending (set on the /clear) goes with the first title seen, which becomes own.copied when it is the copy.
function settleCopy(own, seen, sid, transcriptPath) {
  if (own.copy_pending && seen.title !== null) {
    delete own.copy_pending;
    if (isClearCopy(seen, sid, transcriptPath)) own.copied = seen.title;
  }
  return own.copy_pending === true || (own.copied !== null && seen.title === own.copied && !renameLog.given(seen.renames, seen.title));
}

// takeIn(own, rec, title, adopted) — makes title the hook's last name in both records.
function takeIn(own, rec, title, adopted) {
  for (const r of [own, rec]) {
    r.last_emitted = title;
    if (adopted) r.adopted = true;
    else delete r.adopted;
  }
}

const gaveIt = (r, title) => r.last_emitted === title && !r.adopted;

// isHookName(o, title) -> whether the hook composed title: by the own record alone when there is one, else by the
// shared record and the previous session's.
const isHookName = (o, title) => (o.own.exists ? gaveIt(o.own, title) : gaveIt(o.rec, title) || gaveIt(o.prevLast(), title));

// isComposed(o, title) -> whether title is in the history of names the hook or bin/session-name composed for this session.
const isComposed = (o, title) => (o.own.composed || []).includes(title) || readComposed(o.sid).includes(title);

// titleInForce(o) -> the title the session shows now (own.launch_name before the first custom-title), or null for none
// or a /clear copy.
const titleInForce = ({ own, seen, copied }) => (copied ? null : seen.title ?? own.launch_name ?? null);

// noneName() reads the origin, so it is asked only for a title that ends in this session's sid.
const isNoneName = (o, title) => isSidOf(suffixSid(title), o.sid) && title === o.noneName();

// refusal(o) -> ms of the run that gave a title ./title-check.js refuses, or null. A display of the user's name is none.
function refusal(o) {
  const title = titleInForce(o);
  if (title === null || (o.own.user_base && o.own.user_base.shown === title)) return null;
  return refusedAt({ title, renames: o.seen.renames, own: o.own, isHookMade: () => isHookName(o, title) || isNoneName(o, title) });
}

// isReplaced(s) -> whether the title seen is only the one the hook replaced last (own.replaced), its new name not being
// in the transcript yet: nothing named the session since (the turns tell a title set away and back), and it is no
// display of a user's name.
function isReplaced({ own, seen }) {
  if (!own.replaced || own.replaced !== seen.title || (own.user_base && own.user_base.shown === seen.title)) return false;
  if (!Number.isInteger(own.replaced_turns) || own.replaced_turns !== seen.renames.turns) return false;
  const later = (r) => r.at > (own.emitted_at || 0);
  return !seen.renames.done.some(later) && !(seen.renames.typed && later(seen.renames.typed));
}

// isSpawned({own, seen}) -> whether the title is still the start name of bin/wf-spawn or bin/pm-spawn (#3396), which
// nobody has given again.
const isSpawned = ({ own, seen }) => own.spawn_name !== undefined && own.spawn_name === seen.title && !renameLog.given(seen.renames, seen.title);

// givenOf({own, seen}, title, run) -> own.given when it still speaks for title: no /rename was typed since, and run is
// the one it is tied to, if any.
function givenOf({ own, seen }, title, run) {
  const g = own.given;
  if (!g || g.name !== title || (seen.renames.typed && seen.renames.typed.at > g.at)) return null;
  return g.run_at === undefined || (run && run.at === g.run_at) ? g : null;
}

// judge({own, rec, seen:{title, renames}, copied, sid, prevLast(), noneName()}, candidate) -> {kind: "user" | "hook" |
// "rejected" | "none", title, base, adopted, at}: the title in force; for user, the user's own name without the hook's
// display; for hook, whether the LLM gave it; for rejected, when. own and rec take in a title found to be the hook's,
// never a rejected one.
function judge(o, candidate) {
  const { own, rec, seen } = o;
  const title = titleInForce(o);
  if (title === null) return NONE;
  const user = (base) => ({ kind: "user", title, base });
  const hook = { kind: "hook", title, base: null, adopted: false };
  const asCandidate = () => {
    takeIn(own, rec, title, false);
    own.composed = addName(own.composed, title);
    own.copied = null;
    delete own.launch_name;
    delete own.user_base;
    return hook;
  };
  if (own.user_base && seen.title !== null) {
    if (own.user_base.shown === title) return user(own.user_base.name);
    delete own.user_base;
  }
  if (title === candidate) return asCandidate();
  const run = renameLog.boundRun(seen.renames, title, own.emitted_at ?? own.started_at);
  const given = givenOf(o, title, run);
  const composed = Boolean(run || given) && isComposed(o, title);
  const asked = (run && renameLog.askedOf(run, own)) || (given && given.asked);
  if (asked && !composed) return user(stripWait(title));
  const at = refusal(o);
  if (at !== null) return { kind: "rejected", title, base: null, at };
  if (composed) {
    // A past name becomes the last one given, so the current name and its note are given again.
    if (!gaveIt(own, title)) {
      takeIn(own, rec, title, false);
      delete own.noted_name;
    }
    return hook;
  }
  if (run || given) {
    if (isHookName(o, title)) return hook;
    takeIn(own, rec, title, true);
    return { ...hook, adopted: true };
  }
  if (isSpawned(o)) return hook;
  // A record from before user_base: the decoration of a user name shows in work_user_name only.
  if (!own.user_base && rec.work_user_name !== undefined && stripWait(title) === rec.work_user_name) return user(rec.work_user_name);
  if (isHookName(o, title)) return hook;
  if (isNoneName(o, title)) return asCandidate();
  return user(stripWait(title));
}

function isAbsent(file) {
  try {
    require("fs").statSync(file);
    return false;
  } catch (e) {
    return Boolean(e) && e.code === "ENOENT";
  }
}

// openTitle({own, rec, d, mark, sid, transcriptPath, launch}) -> {seen:{title, renames}, copied, manual}: one read of the
// transcript for the whole prompt, rec's cache left as it was (manual is the new one). launch, the hook input's
// session_title, is a --name only on the very first prompt; later it holds the hook's own names too. A --name that a
// spawn command made (it is in SPAWN_NAME_KEY as well) is own.spawn_name, not the user's.
function openTitle({ own, rec, d, mark, sid, transcriptPath, launch }) {
  const scratch = { manual: rec.manual };
  const seen = readTitle(scratch, transcriptPath);
  const first = !own.exists && !mark && !d.clearInherited && Boolean(transcriptPath);
  const launched = first && typeof launch === "string" && launch && isAbsent(transcriptPath) ? launch : null;
  const spawned = process.env[SPAWN_NAME_KEY];
  if (first && spawned && (seen.title ?? launched) === spawned) own.spawn_name = spawned;
  else if (launched) own.launch_name = launched;
  if (d.copiedName) own.copy_pending = true;
  return { seen, copied: settleCopy(own, seen, sid, transcriptPath), manual: scratch.manual };
}

module.exports = { judge, refusal, titleInForce, isReplaced, isSpawned, takeIn, openTitle, sessionTitle, settleCopy };
