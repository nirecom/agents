"use strict";
// run(input, deps) -> the session name to emit, or null (#299, #2668, #2993). A session with issues gets
// the work name, a PM session the PM name (#2941), one without gets the none name once. A name the user
// gave stays (./title-judge.js). The records make each name emit once. After a resume the first prompt gives a
// " sid-xxxxxxxx" name again while it is still ours; candidateFor is shared with bin/session-name so the
// CLI names a PM session as the hook does. A name recorded for the hook is given here (#3396, ./pending-name.js).
// respond() also returns the text that has the model carry the same name into the app (#3326, ./rename-note.js).
// deps: {fetchTitle?(ref), now?(), spawnSync?, budget?, origin?} — test seams; fail-open, never throws. budget is the
// hook's (hooks/pm-session/budget.js): the tracker read gets min(TRACKER_TIMEOUT_MS, left) and is skipped under GH_MIN_CALL_MS.

const path = require("path");
const { targetFor, refKey } = require("./target");
const { recordSid, readRecord, readOwn, setNewest } = require("./record");
const TJ = require("./title-judge");
const { pmCandidate, staleHeadName } = require("./pm-candidate");
const { NOTHING, saveRecords, publishName } = require("./publish-name");
const { meansOf, byRecord } = require("./rename-means");
const { readPending, bindRun, usePending } = require("./pending-name");
const { noteFor } = require("./rename-note");
const { addName } = require("./composed-names");
const { stripWait } = require("./wait-name");
const SN = require("../lib/session-name");
const { ORIGIN_TIMEOUT_MS } = require("../../bin/lib/forge-kind");
const { GH_MIN_CALL_MS, createHookBudget } = require("../pm-session/budget");

const TRACKER_TIMEOUT_MS = 3000;
const MAX_ATTEMPTS = 3;
const COOLDOWN_MS = 10 * 60 * 1000;
const { TITLE_MAX, cleanTitle } = SN;
// The one place every emitted name is made a single line within NAME_MAX.
const tidy = (name) => (name ? SN.fitName(SN.oneLine(name)) : null);

// originRead(cwd, d) -> {url, failed}; d.origin / d.originFailed (the writer's cached read, null included) spare a
// second git read.
function originRead(cwd, d) {
  if (d && d.origin !== undefined) return { url: d.origin, failed: d.originFailed === true };
  const { readOriginUrl } = require("../workflow-gate/gh-detect");
  return readOriginUrl(cwd, { timeoutMs: ORIGIN_TIMEOUT_MS, spawnSync: d && d.spawnSync });
}
const originOf = (cwd, d) => originRead(cwd, d).url;
const unresolved = (home) => home === require("../lib/home-repo").HOME_UNRESOLVED;

function fetchViaForge(ref, cwd, d, timeoutMs) {
  const fr = require("../lib/forge-router");
  const url = originOf(cwd, d);
  if (!url) return null;
  const { type } = fr.resolveCodehostDescriptor(url, cwd);
  const tracker = fr.resolveTrackerDescriptor({ FORGE_TRACKER: fr.readTrackerConfig(cwd) }, type);
  return tracker.issueTitle(url, ref, { timeoutMs, projectRoot: cwd, spawnSync: d.spawnSync });
}

// repoFor(cwd, spawnSync | d) -> the repo part of the origin URL, else the cwd basename, else null.
function repoFor(cwd, s) {
  const d = typeof s === "function" ? { spawnSync: s } : (s || {});
  let url;
  try { url = originOf(cwd, d); } catch (_) { url = null; }
  return SN.repoNameOf(url) || cleanTitle(path.basename(cwd));
}

// titleFor(ref, rec, d, cwd, now) -> the cached or freshly fetched title; updates rec in place.
function titleFor(ref, rec, d, cwd, now) {
  const key = refKey(ref);
  const hit = rec.titles[key];
  if (hit && typeof hit.title === "string" && hit.title) return hit.title;
  const fail = rec.failures[key];
  const attempts = fail && Number.isInteger(fail.attempts) ? fail.attempts : 0;
  if (attempts >= MAX_ATTEMPTS) return null;
  if (fail && typeof fail.last_failed_at === "number" && now - fail.last_failed_at < COOLDOWN_MS) return null;
  const left = d.budget && typeof d.budget.left === "function" ? d.budget.left() : Infinity;
  // Too little of the hook left for a gh call: skipped, not a failure, so the next prompt tries again.
  if (typeof d.fetchTitle !== "function" && left < GH_MIN_CALL_MS) return null;
  let title;
  try {
    title = cleanTitle(typeof d.fetchTitle === "function" ? d.fetchTitle(ref) : fetchViaForge(ref, cwd, d, Math.min(TRACKER_TIMEOUT_MS, left)));
  } catch (_) {
    title = null;
  }
  if (title) {
    setNewest(rec.titles, key, { title });
    delete rec.failures[key];
  } else {
    setNewest(rec.failures, key, { attempts: attempts + 1, last_failed_at: now });
  }
  return title;
}

// resumeName(sid, rec, o) -> the emitted name again (its suffix moved to this session id) when the title seen still
// equals it and it ends in the sid- suffix; null otherwise (a user's name wins; an old-form or suffix-less name has
// no reader and is not given again).
function resumeName(sid, rec, o) {
  const m = typeof rec.last_emitted === "string" && rec.last_emitted.match(SN.SESSION_NAME_SUFFIX_RE);
  if (!m || o.seen.title !== rec.last_emitted || o.judge(null).kind === "user") return null;
  return rec.last_emitted.slice(0, m.index) + SN.sessionSuffix(sid);
}

function repoName(cwd, d, sid) {
  const repo = repoFor(cwd, d);
  return repo ? SN.composeSessionName({ kind: "none", repo, sessionId: sid }) : null;
}

// wantsRepoName(rec, d, transcriptPath, o) -> whether a session without issues still has no name of its own: neither one
// this hook gave nor a custom-title (even an empty one, or a --name). A name a /clear copied over is not its own; a
// refused title (./title-check.js) and the start name of a spawned session are none.
function wantsRepoName(rec, d, transcriptPath, o) {
  if (o) return o.copied || o.refused() || (o.own.last_emitted === null && (o.seen.title === null || TJ.isSpawned(o)) && !o.own.launch_name);
  if (d && d.copiedName) return true;
  return rec.last_emitted === null && (!transcriptPath || require("./custom-title").latestCustomTitleCached(rec, transcriptPath) === null);
}

// candidateFor(target, rec, d, cwd, now, sid, transcriptPath, home, o?) -> the name this prompt asks for, or null.
// home (the cwd's home repo, #3026) makes its refs show as #N. d.copiedName (the first prompt after a /clear, #3056 p3):
// the custom-title Claude Code copied over is not the user's, so this session's own name is given once.
// The last name is read for display only (#3056 p3 S3): a hand-made "-obsolete" head stays; the role comes from target.
// o is run's context (./title-judge.js, ./pm-candidate.js); bin/session-name passes none and judges nothing.
function candidateFor(target, rec, d, cwd, now, sid, transcriptPath, home, o) {
  if (target.kind === "none") return wantsRepoName(rec, d, transcriptPath, o) ? repoName(cwd, d, sid) : null;
  if (target.kind === "pm" || target.kind === "retired") return pmCandidate(target, rec, d, cwd, now, sid, transcriptPath, home, o);
  if (unresolved(home)) return null;
  const title = titleFor(target.refs[0], rec, d, cwd, now);
  if (!title) return null;
  return SN.composeSessionName({ kind: target.kind, refs: target.refs, title: target.objective || title, sessionId: sid, home });
}

// homeFor(rec, cwd, d, refs, given?) -> the cwd's home repo through rec.home, null, or HOME_UNRESOLVED (home-repo.js);
// given is the writer's {url, failed}. An origin read here is kept in d.origin / d.originFailed.
// null without a read when no ref names its repo: a bare #N shows as #N whatever the home is.
function homeFor(rec, cwd, d, refs, given) {
  if (!(Array.isArray(refs) && refs.some((r) => r && r.repo))) return null;
  const { homeRepoCached } = require("../lib/home-repo");
  return homeRepoCached(rec, cwd, () => { const r = originRead(cwd, d); d.origin = r.url; d.originFailed = r.failed; return r; }, given);
}

// prevSidOf(state) -> the previous session of the chain, or null.
const prevSidOf = (state) => (state && require("../workflow-state/state-ancestry").stateAncestors(state).at(-1)) || null;

function isTypedResume(prompt) {
  return require("../lib/typed-slash-command").classifyTypedSlashCommand(prompt, ["resume-session"]).status === "hit";
}

// writerFailure(input, e) -> the refusal for a PM-command prompt (hit or undecidable) whose writer threw,
// else {} (the prompt passes as before, #2942).
function writerFailure(input, e) {
  try {
    const { classifyTypedSlashCommand } = require("../lib/typed-slash-command");
    const { NAMES } = require("../pm-session/names");
    const c = classifyTypedSlashCommand(input && input.prompt, NAMES);
    if (c.status === "none") return {};
    const what = c.status === "hit" ? `/${c.name}` : "this prompt";
    return { block: `[pm-session] ${what} refused: the PM writer failed (${String(e && e.message).split("\n")[0]}). Retry; if it keeps failing, report it.` };
  } catch (_) {
    return {};
  }
}

// probeAnswer(input) -> "peer probe recorded" after recording which sid got a peer probe's nonce (#3056 p3 S6), or null.
// The block keeps the probe out of the model's turn; the reason carries no nonce.
function probeAnswer(input) {
  try {
    const P = require("../lib/peer-address/probe");
    const nonce = P.nonceOf(input && input.prompt);
    if (!nonce) return null;
    P.recordAnswer(nonce, input.session_id);
    return "peer probe recorded";
  } catch (_) {
    return null;
  }
}

// respond(input, deps) -> {block, context, notice, title}: the PM writer (#2941) runs first so a typed
// /pm-init names its own prompt; a writer that throws refuses a PM-command prompt and passes any other.
// notice is the writer's one sentence for the user (the entry emits it as systemMessage).
// One budget per hook run (#3152): the writer and run() share it through deps.budget. Without one the run starts
// now; the hook entry hands the budget counted from its process start.
function respond(input, deps) {
  const probe = probeAnswer(input);
  if (probe) return { block: probe, context: null, notice: null, title: null };
  const d = deps && deps.budget ? deps : Object.assign({}, deps, { budget: createHookBudget({ startedAt: Date.now() }) });
  let w;
  const ch = require("../pm-session/clear-handover").maybeRun(input, d) || {};
  try { w = require("../pm-session/writer").runPmWriter(input, d) || {}; } catch (e) { w = writerFailure(input, e); }
  if (w.block) return { block: w.block, context: null, notice: null, title: null };
  const cwd = typeof (input && input.cwd) === "string" && input.cwd ? input.cwd : process.cwd();
  const homeOf = () => require("../lib/home-repo").homeRepoFromOrigin(originOf(require("../lib/branch-diff").toWindowsPath(cwd), d));
  let sw;
  try { sw = require("../lib/session-wait/typed").run(input, { homeOf }) || {}; } catch (e) { sw = require("../lib/session-wait/typed").failure(input, e); }
  if (sw.block) return { block: sw.block, context: null, notice: null, title: null };
  // One user notice: the /clear hand-over's (its stale-name notice, S4), the writer's and /session-wait's.
  const notice = [ch.notice, w.notice, sw.notice].filter(Boolean).join("\n") || null;
  const retired = require("../pm-session/retired-notice").contextFor(input && input.session_id);
  const named = nameSession(input, d);
  return { block: null, context: [ch.context, w.context, retired, named.note].filter(Boolean).join("\n") || null, notice, title: named.title };
}

const run = (input, deps) => nameSession(input, deps).title;

// nameSession(input, deps) -> {title, note}: the name to emit and the text asking the model to carry it into the tab.
function nameSession(input, deps) {
  try {
    const { readState, SESSION_ID_VALID_RE } = require("../workflow-state");
    const { toWindowsPath } = require("../lib/branch-diff");
    const cached = input && Object.prototype.hasOwnProperty.call(input, "__origin");
    // Always a copy: homeFor memoizes the origin in d.origin for this run only.
    const d = cached ? Object.assign({}, deps, { origin: input.__origin }) : Object.assign({}, deps);
    const sid = input && input.session_id;
    if (typeof sid !== "string" || !SESSION_ID_VALID_RE.test(sid)) return NOTHING;
    const state = readState(sid);
    // No state: no chain to follow, so the record lives in this session's own control dir.
    const recSid = state ? recordSid(sid, state) : sid;
    if (!recSid) return NOTHING;
    const mark = SN.takeResumeMark(sid);
    if (mark === "clear") d.copiedName = true;
    const now = typeof d.now === "function" ? d.now() : Date.now();
    const own = readOwn(sid);
    const ownBefore = JSON.stringify(own);
    if (own.started_at === undefined) own.started_at = now;
    // A /clear hand-over without a resume mark: the copied custom-title is not the user's until this session writes.
    if (d.clearInherited && !own.exists) d.copiedName = true;
    const rec = readRecord(recSid);
    const before = JSON.stringify(rec);
    const [shownBefore, waitBefore] = [own.last_emitted, rec.wait_base];
    const target = targetFor(sid, state, input.prompt, rec);
    const cwd = toWindowsPath(typeof input.cwd === "string" && input.cwd ? input.cwd : process.cwd());
    const ctx = state && state.session_start_context;
    const rawT = typeof input.transcript_path === "string" && input.transcript_path ? input.transcript_path : ctx && ctx.transcript_path;
    const transcriptPath = typeof rawT === "string" && rawT ? toWindowsPath(rawT) : null;
    const given = cached ? { url: input.__origin, failed: input.__originFailed === true } : undefined;
    const home = target.kind === "none" ? null : homeFor(rec, cwd, d, target.refs, given);
    const prevSid = prevSidOf(state);
    const o = { own, rec, sid, ...TJ.openTitle({ own, rec, d, mark, sid, transcriptPath, launch: input.session_title }) };
    const real = o.seen;
    const pend = readPending(sid);
    bindRun(own, real, pend);
    let judged;
    o.prevLast = () => (prevSid ? readOwn(prevSid) : { last_emitted: null });
    o.noneName = () => repoName(cwd, d, sid);
    o.judge = (candidate) => judged || (judged = TJ.judge(o, candidate));
    let found;
    const means = () => (found === undefined ? (found = meansOf(sid)) : found);
    const mine = target.kind === "pm" || target.kind === "retired";
    const wait = state && state.session_wait;
    const waitHome = home || (wait ? homeFor(rec, cwd, d, wait.refs, given) : null);
    // /resume-session gives a session without issues its name itself, so this prompt gives none (#3326) — unless the
    // session cannot carry a name over, or shows a title that must not stay.
    const deferred = target.kind === "none" && isTypedResume(input.prompt) && TJ.refusal(o) === null && means() !== null;
    const used = pend && !deferred && means() ? usePending(o, pend, { prompt: input.prompt, target, waiting: Boolean(wait && Array.isArray(wait.refs) && wait.refs.length > 0) }) : null;
    const refusedAt = TJ.refusal(o);
    o.refused = () => refusedAt !== null;
    let name = deferred ? null : tidy(candidateFor(target, rec, d, cwd, now, sid, transcriptPath, home, o));
    // An unresolved home stops every emit of this prompt, the fallbacks included (no candidate is another matter).
    // The wait decoration is skipped with them, so rec.wait_base stays for a later prompt to restore.
    const stopped = deferred || unresolved(home) || unresolved(waitHome);
    // fresh: the name composed by this prompt; source: the name the final one was made from.
    let fresh = o.userBase ? null : name;
    let source = null;
    if (stopped) name = null;
    else {
      const refused = o.judge(name).kind === "rejected";
      if (refused && !name) name = fresh = tidy(o.noneName());
      // A session wait state decorates a work / none name and restores it on clear (#3228, ./wait-name.js).
      const waited = mine ? null : require("./wait-name").nameFor({ target, rec, own, wait, candidate: name, judged, copied: o.copied, home: waitHome, sid, prevSid });
      if (waited) { name = tidy(waited.name); o.userBase = waited.userBase; }
      source = (waited && rec.wait_base) || name;
      if (!refused && !used && name === (mine ? own.last_emitted : rec.last_emitted)) name = null;
      const keep = refused || Boolean(waited && waited.keep);
      if (!name && !keep && mark === "resume") name = source = tidy(resumeName(sid, rec, o));
      if (!name && !keep) [name, source] = [tidy(staleHeadName(target, sid, o)), o.seen.title];
    }
    const past = own.composed || [];
    const fromWait = source === waitBefore && stripWait(shownBefore) !== shownBefore && past.includes(shownBefore);
    const composed = name && !o.userBase && (source === fresh || past.includes(source) || fromWait) ? name : null;
    const settled = used && used.settle(stopped ? null : name || tidy(pend.name), judged);
    // After settle, which may put own back.
    if (composed) own.composed = addName(own.composed, composed);
    if (used) name = settled && settled.name;
    rec.manual = o.manual;
    const records = { recSid, sid, rec, own, before, ownBefore, cleared: Boolean(d.copiedName) };
    if (!name) return saveRecords(records);
    const isRepoName = () => target.kind === "none" && name === o.noneName();
    // A pending name given as it is needs no note where the note asks for a record: that very record is there.
    const recorded = Boolean(settled) && settled.asIs && byRecord(means());
    const note = recorded ? null : noteFor({ sid, name, title: real.title, own, judged, now, isRepoName, means });
    const { adopted, userBase } = settled || { adopted: false, userBase: o.userBase };
    return publishName({ ...records, name, adopted, pendingId: used && pend.id, userBase, seen: real, now, needsOwn: mine || Boolean(userBase) || Boolean(used), note });
  } catch (_) {
    return NOTHING;
  }
}

module.exports = { run, respond, titleFor, repoFor, candidateFor, homeFor, ORIGIN_TIMEOUT_MS, TRACKER_TIMEOUT_MS, MAX_ATTEMPTS, COOLDOWN_MS, TITLE_MAX };
