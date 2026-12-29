"use strict";
// The title a session takes over from its session-upstream (#3326), for `resume-session-detect --from`: the skill has
// the model set it with renameSession. Reads both sessions' title records and transcripts; writes nothing.

const path = require("path");
const SN = require("../lib/session-name");
const TJ = require("./title-judge");
const { targetFor } = require("./target");
const { recordSid, readRecord, readOwn } = require("./record");
const { stripWait, decorateWait, moveSid } = require("./wait-name");

const NO_NAME = { last_emitted: null };

// opened(sid, cwd) -> {sid, state, own, rec, seen, copied, cwd}: what title.run knows about sid's title. own and rec are
// this read's own copies, so judging them changes no file.
function opened(sid, cwd) {
  const { readState } = require("../workflow-state");
  const { path: file, ...seen } = TJ.sessionTitle(sid);
  const state = readState(sid);
  const recSid = state ? recordSid(sid, state) : sid;
  const rec = recSid ? readRecord(recSid) : { v: 1, last_emitted: null, titles: {}, failures: {} };
  const own = readOwn(sid);
  return { sid, state, own, rec, seen, copied: TJ.settleCopy(own, seen, sid, file), cwd };
}

function judgedTitle(s, candidate) {
  const prev = s.state && require("../workflow-state/state-ancestry").stateAncestors(s.state).at(-1);
  const noneName = () => {
    const repo = s.cwd ? require("./title").repoFor(s.cwd, {}) : null;
    return repo ? SN.composeSessionName({ kind: "none", repo, sessionId: s.sid }) : null;
  };
  return TJ.judge({ ...s, prevLast: () => (prev ? readOwn(prev) : NO_NAME), noneName }, candidate);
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

const isPm = (target) => target.kind === "pm" || target.kind === "retired";

// userHead(name, target) -> the user's name with the head it may keep here: an obsolete head becomes the active one, a
// retired head stays only in a retired PM session.
function userHead(name, target) {
  const head = SN.parseHead(name);
  if (!head || head.state === "active" || (head.state === "retired" && target.kind === "retired")) return name;
  return `${head.state === "obsolete" ? SN.levelHead(head.level, false) : ""} ${SN.stripHead(name)}`.trim();
}

const unresolved = (home) => home === require("../lib/home-repo").HOME_UNRESOLVED;

// pmName(s, target, hookTitle) -> the PM session's own name, its body from hookTitle ({title, adopted}) when no issue
// title is at hand; null when target is no PM or the home repo cannot be read.
function pmName(s, target, hookTitle) {
  if (!isPm(target)) return null;
  const T = require("./title");
  const d = { hookTitle };
  const home = T.homeFor(s.rec, s.cwd, d, target.refs);
  return unresolved(home) ? null : T.candidateFor(target, s.rec, d, s.cwd, Date.now(), s.sid, null, home);
}

// pick(up, here, target) -> {name, is_asked_for}: the session-upstream's user name, this PM session's own name, or the
// hook-side title of a session-upstream that is no PM; null for none.
function pick(up, here, target) {
  const title = judgedTitle(up, null);
  if (title.kind === "user") return { name: title.base, is_asked_for: true };
  const hooked = title.kind === "hook" ? title : null;
  if (isPm(target)) {
    const name = pmName(here, target, hooked);
    return name ? { name, is_asked_for: false } : null;
  }
  if (!hooked || require("../pm-session/schema").hasPmMark(up.state)) return null;
  return { name: hooked.title, is_asked_for: false };
}

// renameFor({downstreamSid, upstreamSid, view}) -> {name, is_asked_for} for renameSession, or null: this session cannot
// rename, already has a user's name, or its inheritance (view.inherit_result) was tried and failed.
function renameFor({ downstreamSid, upstreamSid, view }) {
  if (!require("./rename-capable").canRename(downstreamSid)) return null;
  const failed = view.inherit_result && view.inherit_result.attempted && view.inherit_result.ok !== true;
  if (failed) return null;
  const { toWindowsPath } = require("../lib/branch-diff");
  const here = opened(downstreamSid, path.resolve(toWindowsPath(process.cwd())));
  const target = targetFor(downstreamSid, here.state, "", here.rec);
  if (!isReplaced(here) && judgedTitle(here, pmName(here, target, null)).kind === "user") return null;
  const picked = pick(opened(upstreamSid, null), here, target);
  if (!picked) return null;
  let name = moveSid(stripWait(SN.oneLine(picked.name)), upstreamSid, downstreamSid);
  if (picked.is_asked_for) name = userHead(name, target);
  else if (!isPm(target)) name = SN.stripHead(name);
  const wait = here.state && here.state.session_wait;
  if (!isPm(target) && wait && Array.isArray(wait.refs) && wait.refs.length > 0) {
    const home = require("./title").homeFor(here.rec, here.cwd, {}, wait.refs);
    if (unresolved(home)) return null;
    name = decorateWait(name, wait.refs, home);
  }
  name = SN.fitName(name);
  return name ? { name, is_asked_for: picked.is_asked_for } : null;
}

module.exports = { renameFor };
