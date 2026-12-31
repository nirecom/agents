"use strict";
// The title a session takes over from its session-upstream (#3326), for `resume-session-detect --from`: the skill has
// the model set it with the app's rename tool, or the hook gives it (./rename-means.js).
// Reads both sessions' title records and transcripts; writes nothing.

const path = require("path");
const SN = require("../lib/session-name");
const TJ = require("./title-judge");
const { targetFor } = require("./target");
const { recordSid, readRecord, readOwn } = require("./record");
const { stripWait, decorateWait, moveSid } = require("./wait-name");
const { meansOf, byRecord, callOf } = require("./rename-means");
const { readPending, bindRun } = require("./pending-name");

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
  bindRun(own, seen, readPending(sid));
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

// pick(up, here, target) -> {name, asked}: the session-upstream's user name, this PM session's own name, or the
// hook-side title of a session-upstream that is no PM; null for none.
function pick(up, here, target) {
  const title = judgedTitle(up, null);
  if (title.kind === "user") return { name: title.base, asked: true };
  const hooked = title.kind === "hook" ? title : null;
  if (isPm(target)) {
    const name = pmName(here, target, hooked);
    return name ? { name, asked: false } : null;
  }
  if (!hooked || require("../pm-session/schema").hasPmMark(up.state)) return null;
  return { name: hooked.title, asked: false };
}

// renameFor({downstreamSid, upstreamSid, view}) -> {name, asked, record, call}, or null: this session cannot carry a
// name over, already has a user's name, or its inheritance (view.inherit_result) was tried and failed. record: whether
// the name must be recorded for the hook (./pending-name.js) first; call: the tool call {tool, input}, null without one.
function renameFor({ downstreamSid, upstreamSid, view }) {
  const means = meansOf(downstreamSid);
  if (!means) return null;
  const failed = view.inherit_result && view.inherit_result.attempted && view.inherit_result.ok !== true;
  if (failed) return null;
  const { toWindowsPath } = require("../lib/branch-diff");
  const here = opened(downstreamSid, path.resolve(toWindowsPath(process.cwd())));
  const target = targetFor(downstreamSid, here.state, "", here.rec);
  if (!TJ.isReplaced(here) && judgedTitle(here, pmName(here, target, null)).kind === "user") return null;
  const picked = pick(opened(upstreamSid, null), here, target);
  if (!picked) return null;
  let name = moveSid(stripWait(SN.oneLine(picked.name)), upstreamSid, downstreamSid);
  if (picked.asked) name = userHead(name, target);
  else if (!isPm(target)) name = SN.stripHead(name);
  const wait = here.state && here.state.session_wait;
  if (!isPm(target) && wait && Array.isArray(wait.refs) && wait.refs.length > 0) {
    const home = require("./title").homeFor(here.rec, here.cwd, {}, wait.refs);
    if (unresolved(home)) return null;
    name = decorateWait(name, wait.refs, home);
  }
  name = SN.fitName(name);
  if (!name) return null;
  const { asked } = picked;
  return { name, asked, record: byRecord(means), call: means.kind === "tool" ? callOf(means, name, asked) : null };
}

module.exports = { renameFor };
