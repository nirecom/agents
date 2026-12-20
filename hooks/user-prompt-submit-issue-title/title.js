"use strict";
// run(input, deps) -> the session name to emit, or null (#299, #2668, #2993). A session with issues gets
// the work name, a PM session the pm name (#2941), one without gets the none name once, unless its
// transcript already holds a custom-title (a /rename from before the hook): that name stays. The record
// makes each name emit once, so a later /rename stays too. After a resume the first prompt gives a
// " sid-xxxxxxxx" name again while it is still ours; candidateFor is shared with bin/session-name so the
// CLI names a PM session as the hook does.
// deps: {fetchTitle?(ref), now?(), spawnSync?, budget?, origin?} — test seams; fail-open, never throws. budget is the
// hook's (hooks/pm-session/budget.js): the tracker read gets min(TRACKER_TIMEOUT_MS, left) and is skipped under GH_MIN_CALL_MS.

const path = require("path");
const { targetFor, refKey } = require("./target");
const { recordSid, readRecord, writeRecord, setNewest } = require("./record");
const SN = require("../lib/session-name");
const { ORIGIN_TIMEOUT_MS } = require("../../bin/lib/forge-kind");
const { GH_MIN_CALL_MS, createHookBudget } = require("../pm-session/budget");

const TRACKER_TIMEOUT_MS = 3000;
const MAX_ATTEMPTS = 3;
const COOLDOWN_MS = 10 * 60 * 1000;
const { TITLE_MAX, cleanTitle } = SN;

// d.origin (the writer's cached input.__origin, null included) spares a second git read.
function originOf(cwd, d) {
  if (d && d.origin !== undefined) return d.origin;
  const { originUrl } = require("../workflow-gate/gh-detect");
  return originUrl(cwd, { timeoutMs: ORIGIN_TIMEOUT_MS, spawnSync: d && d.spawnSync });
}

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

// The transcript's latest custom-title, read incrementally through rec.manual (./custom-title.js).
const latestCustomTitle = (rec, transcriptPath) => require("./custom-title").latestCustomTitleCached(rec, transcriptPath);

// resumeName(sid, rec, transcriptPath) -> the emitted name again (its suffix moved to this session id)
// when the transcript's latest custom-title still equals it and it ends in the sid- suffix; null
// otherwise (a /rename wins; an old-form or suffix-less name has no reader and is not given again).
function resumeName(sid, rec, transcriptPath) {
  if (typeof rec.last_emitted !== "string") return null;
  const m = rec.last_emitted.match(SN.SESSION_NAME_SUFFIX_RE);
  if (!m || !transcriptPath) return null;
  if (latestCustomTitle(rec, transcriptPath) !== rec.last_emitted) return null;
  return rec.last_emitted.slice(0, m.index) + SN.sessionSuffix(sid);
}

// candidateFor(target, rec, d, cwd, now, sid, transcriptPath, home) -> the name this prompt asks for, or null.
// A transcript that already carries a custom-title (a /rename from before the record, even an empty one) is the user's: no none name.
// home (the cwd's home repo, #3026) makes its refs show as #N. d.copiedName (the first prompt after a /clear, #3056 p3):
// the custom-title Claude Code copied over is not the user's, so this session's own name is given once.
// The last name is read for display only (#3056 p3 S3): a hand-made "-obsolete" head stays; the role comes from target.
function candidateFor(target, rec, d, cwd, now, sid, transcriptPath, home) {
  const copied = Boolean(d && d.copiedName);
  if (target.kind === "none") {
    if (rec.last_emitted !== null && !copied) return null;
    if (transcriptPath && !copied && latestCustomTitle(rec, transcriptPath) !== null) return null;
    const repo = repoFor(cwd, d);
    return repo ? SN.composeSessionName({ kind: "none", repo, sessionId: sid }) : null;
  }
  if (target.kind === "pm" || target.kind === "retired") {
    // A scratch record: this peek leaves rec (and its manual cache) as it was.
    const last = transcriptPath && !copied ? latestCustomTitle({ manual: rec.manual }, transcriptPath) : null;
    const shown = SN.parseHead(last);
    if (shown && shown.state === "obsolete") return null;
    // No title for #A (none, or given up): the refs stay, with the objective as the title (#3203), or none at all.
    const fetched = target.refs.length > 0 ? titleFor(target.refs[0], rec, d, cwd, now) : null;
    const title = fetched || target.objective || null;
    return SN.composeSessionName({ kind: "pm", retired: target.kind === "retired", name: target.name, level: target.level, refs: target.refs, title, sessionId: sid, home });
  }
  const title = titleFor(target.refs[0], rec, d, cwd, now);
  if (!title) return null;
  return SN.composeSessionName({ kind: target.kind, refs: target.refs, title: target.objective || title, sessionId: sid, home });
}

// staleHeadName(target, rec, sid, transcriptPath) -> for a session without `pm` (state says workflow), its last name with
// an active level head moved to that level's retired head (#3056 p3 S3 (f)); null for any other name. Display only.
// A name ending in another session's sid- suffix was copied over (/clear) and speaks for that session: left alone.
function staleHeadName(target, rec, sid, transcriptPath) {
  if ((target.kind !== "none" && target.kind !== "work") || !transcriptPath) return null;
  const last = latestCustomTitle({ manual: rec.manual }, transcriptPath);
  const m = typeof last === "string" ? last.match(SN.SESSION_NAME_SUFFIX_RE) : null;
  return m && m[1] !== sid.slice(0, 8) ? null : SN.retireHead(last);
}

// homeFor(rec, cwd, d, refs, given) -> the cwd's home repo through rec.home; an origin read here is kept in d.origin.
// null without a read when no ref names its repo: a bare #N shows as #N whatever the home is.
function homeFor(rec, cwd, d, refs, given) {
  if (!(Array.isArray(refs) && refs.some((r) => r && r.repo))) return null;
  const { homeRepoCached } = require("../lib/home-repo");
  return homeRepoCached(rec, cwd, () => { const url = originOf(cwd, d); d.origin = url; return url; }, given);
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
  return { block: null, context: [ch.context, w.context, retired].filter(Boolean).join("\n") || null, notice, title: run(input, d) };
}

function run(input, deps) {
  try {
    const { readState, SESSION_ID_VALID_RE } = require("../workflow-state");
    const { toWindowsPath } = require("../lib/branch-diff");
    const cached = input && Object.prototype.hasOwnProperty.call(input, "__origin");
    // Always a copy: homeFor memoizes the origin in d.origin for this run only.
    const d = cached ? Object.assign({}, deps, { origin: input.__origin }) : Object.assign({}, deps);
    const sid = input && input.session_id;
    if (typeof sid !== "string" || !SESSION_ID_VALID_RE.test(sid)) return null;
    const state = readState(sid);
    // No state: no chain to follow, so the record lives in this session's own control dir.
    const recSid = state ? recordSid(sid, state) : sid;
    if (!recSid) return null;
    const mark = SN.takeResumeMark(sid);
    if (mark === "clear") d.copiedName = true;
    const rec = readRecord(recSid);
    const before = JSON.stringify(rec);
    const target = targetFor(sid, state, input.prompt, rec);
    const now = typeof d.now === "function" ? d.now() : Date.now();
    const cwd = toWindowsPath(typeof input.cwd === "string" && input.cwd ? input.cwd : process.cwd());
    const ctx = state && state.session_start_context;
    const rawT = typeof input.transcript_path === "string" && input.transcript_path ? input.transcript_path : ctx && ctx.transcript_path;
    const transcriptPath = typeof rawT === "string" && rawT ? toWindowsPath(rawT) : null;
    const home = target.kind === "none" ? null : homeFor(rec, cwd, d, target.refs, cached ? input.__origin : undefined);
    let name = candidateFor(target, rec, d, cwd, now, sid, transcriptPath, home);
    // A session wait state decorates a work / none name and restores it on clear (#3228, ./wait-name.js).
    const wait = state && state.session_wait;
    const waitHome = home || (wait ? homeFor(rec, cwd, d, wait.refs, cached ? input.__origin : undefined) : null);
    const waited = require("./wait-name").nameFor({ target, rec, wait, candidate: name, transcriptPath, copied: Boolean(d.copiedName), home: waitHome });
    if (waited) name = waited.name;
    if (name === rec.last_emitted) name = null;
    const keep = Boolean(waited && waited.keep);
    if (!name && !keep && mark === "resume") name = resumeName(sid, rec, transcriptPath);
    if (!name && !keep && !d.copiedName) name = staleHeadName(target, rec, sid, transcriptPath);
    if (!name) {
      if (JSON.stringify(rec) !== before) writeRecord(recSid, rec);
      return null;
    }
    rec.last_emitted = name;
    return writeRecord(recSid, rec) ? name : null;
  } catch (_) {
    return null;
  }
}

module.exports = { run, respond, titleFor, repoFor, candidateFor, homeFor, ORIGIN_TIMEOUT_MS, TRACKER_TIMEOUT_MS, MAX_ATTEMPTS, COOLDOWN_MS, TITLE_MAX };
