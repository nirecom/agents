"use strict";
// hooks/lib/notes-session-owner.js — who the `Session-ID:` line of a WORKTREE_NOTES.md stands for now (#3197).
// ownerOfNotes(noted, currentSid) -> the current session when the line names one of its ancestors, else the line's id.
// reassignNotesSession({sid, worktreePath, claimEnded}) -> {changed, reason, noted?}: rewrites the line to sid when it
// names an ancestor of sid. claimEnded: another session the line names becomes an ancestor first, only when its state
// points at this worktree and it is known to have ended; its state is not copied. Otherwise nothing changes and `noted`
// comes with the reason: "worktree-not-confirmed" (no state, or not this worktree) or "may-be-running".

const fs = require("fs");
const path = require("path");
const { toWindowsPath } = require("./branch-diff");
const { NOTES_BASENAME, readSessionIdFromWorktreeNotes } = require("./worktree-notes-session-ids");
const { readSessionsEntries, isPidAlive } = require("./claude-sessions");

const LINE_RE = /^(Session-ID:[ \t]*)(\S+)([ \t]*\r?)$/m;

// Lazy: state-io reaches the session id resolvers, which require this module.
const ancestry = () => require("../workflow-state/state-ancestry");
const stateIo = () => require("../workflow-state/state-io");

function ancestorsOf(sid) {
  const { isValidSid, stateAncestors } = ancestry();
  return isValidSid(sid) ? stateAncestors(stateIo().readState(sid)) : [];
}

function ownerOfNotes(noted, currentSid) {
  if (!noted) return null;
  try {
    return ancestorsOf(currentSid).includes(noted) ? currentSid : noted;
  } catch (_) {
    return noted;
  }
}

function hasEnded(sid) {
  const entries = readSessionsEntries(["sessionId", "pid"], { strict: true, emptyOk: true });
  return Array.isArray(entries) && !entries.some((e) => e.sessionId === sid && isPidAlive(e.pid));
}

// The line is agent-written, and an id nobody runs under also reads as ended: its own state must name this worktree.
function standsIn(noted, worktreePath) {
  const { resolveSessionWorktreePath } = require("../workflow-state/resolve-worktree-path");
  const { normalizePathForCompare } = require("./repo-identity");
  const owned = resolveSessionWorktreePath(noted);
  return owned !== null && normalizePathForCompare(owned) === normalizePathForCompare(toWindowsPath(worktreePath));
}

function hasOwnArtifacts(sid) {
  const dir = require("./workflow-plans-dir").getWorkflowPlansDir();
  try {
    return fs.readdirSync(dir).some((f) => f.startsWith(`${sid}-`) && f.endsWith(".md"));
  } catch (e) {
    if (e && e.code === "ENOENT") return false;
    throw e;
  }
}

function addAncestor(sid, noted) {
  const { stateAncestors, dedupKeepFirst, isValidSid } = ancestry();
  const inherited = ancestorsOf(noted);
  const named = hasOwnArtifacts(sid);
  stateIo().updateTopLevel(sid, (st) => {
    const own = stateAncestors(st);
    // The first ancestor names the plans and the progress file of a state without first_session_id.
    if (named && own.length === 0 && !isValidSid(st.first_session_id)) st.first_session_id = sid;
    st.previous_session_ids = dedupKeepFirst([...own, ...inherited, noted]);
  });
}

function rewriteLine(file, sid) {
  const tmp = `${file}.${process.pid}.tmp`;
  const text = fs.readFileSync(file, "utf8");
  try {
    fs.writeFileSync(tmp, text.replace(LINE_RE, (_m, head, _old, tail) => head + sid + tail));
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

function reassignNotesSession({ sid, worktreePath, claimEnded = false }) {
  const unchanged = (reason) => ({ changed: false, reason });
  if (!ancestry().isValidSid(sid) || typeof worktreePath !== "string" || !worktreePath) return unchanged("no-worktree");
  const file = path.join(toWindowsPath(worktreePath), NOTES_BASENAME);
  const noted = readSessionIdFromWorktreeNotes(file);
  if (!noted) return unchanged("no-line");
  if (noted === sid) return unchanged("already-own");
  if (!ancestorsOf(sid).includes(noted)) {
    const unconfirmed = (reason) => ({ changed: false, reason, noted });
    if (!claimEnded || !stateIo().readState(sid)) return unchanged("not-an-ancestor");
    if (ancestorsOf(noted).includes(sid)) return unchanged("named-by-own-downstream");
    if (!ancestry().isValidSid(noted) || !standsIn(noted, worktreePath)) return unconfirmed("worktree-not-confirmed");
    if (!hasEnded(noted)) return unconfirmed("may-be-running");
    addAncestor(sid, noted);
  }
  rewriteLine(file, sid);
  return { changed: true, reason: null };
}

module.exports = { ownerOfNotes, reassignNotesSession };
