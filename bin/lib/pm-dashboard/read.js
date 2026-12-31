"use strict";
// What the PM dashboard shows (#2944): the PM's stored sequence, and per issue its state from three sources — the
// forge (state, title, open PR), the board (WIP holder) and the live sessions of this host. An issue is "not-started"
// only when all three were read and hold nothing; a source that was not read gives "unknown" and a reason.

const path = require("node:path");
const HOOKS = path.join(__dirname, "..", "..", "..", "hooks");
const io = require(path.join(HOOKS, "workflow-state", "state-io"));
const { refKey, refDisplay, resolveRepo } = require(path.join(HOOKS, "lib", "issue-identity"));
const { batchedGraphql } = require("../forge-issue-links");
const { validatePayload, issuesOf, SeqRefusal } = require("../pm-state/sequence");
const proc = require("../session-sync/proc");
const { toMsys2Posix } = require("../../workflow/lib/workflow-init/spawn-env");

const WIP_STATE = toMsys2Posix(path.join(__dirname, "..", "..", "github-issues", "wip-state.sh"));
const TOTAL_MS = 15000;
// The forge read blocks this process, so it ends early enough for the board's answers to be collected.
const FORGE_MS = 11000;
const CENSUS_MS = 3000;

const FORGE_FIELDS = "number state title closedByPullRequestsReferences(first:50){nodes{number state repository{nameWithOwner}}}";

// lang-check: ignore -- the JA strings are user-facing text shown when CONV_LANG is Japanese.
const REASONS = {
  japanese: {
    forge: (why, refs) => `forge から issue を読めませんでした（${why}）: ${refs}`,
    board: (why, refs) => `board の WIP を読めませんでした（${why}）: ${refs}`,
    sessions: () => "起動中の session の一覧を読めませんでした",
    session: (sids) => `state を読めない session があり、担当の issue が分かりません: ${sids}`,
  },
  english: {
    forge: (why, refs) => `The forge did not give these issues (${why}): ${refs}`,
    board: (why, refs) => `The board did not give the WIP holder (${why}): ${refs}`,
    sessions: () => "The running sessions could not be listed",
    session: (sids) => `The state of a running session could not be read, so its issues are not known: ${sids}`,
  },
};

// readSequence() -> {sid, tables} of the calling PM session, or {reason: "no-pm-state"|"no-sequence"|"sequence-unreadable"}.
function readSequence() {
  const { resolveSessionId } = require(path.join(HOOKS, "workflow-state", "session-id"));
  const { isActivePm } = require(path.join(HOOKS, "pm-session", "schema"));
  const sid = resolveSessionId();
  if (typeof sid !== "string" || !io.SESSION_ID_VALID_RE.test(sid)) return { reason: "no-pm-state" };
  let raw = null;
  try { raw = io.readRawState(sid); } catch (_) { /* no usable state */ }
  if (!isActivePm(raw)) return { reason: "no-pm-state" };
  const tables = raw.pm.sequence ? raw.pm.sequence.tables : null;
  if (tables == null) return { reason: "no-sequence" };
  try {
    validatePayload({ tables });
  } catch (e) {
    if (e instanceof SeqRefusal) return { reason: "sequence-unreadable" };
    throw e;
  }
  return issuesOf(tables).length > 0 ? { sid, tables } : { reason: "no-sequence" };
}

function readForgeNode(n) {
  const prs = n.closedByPullRequestsReferences && n.closedByPullRequestsReferences.nodes;
  if (!["OPEN", "CLOSED"].includes(n.state) || !Array.isArray(prs)) return { ok: false, reason: "parse_failed" };
  const pr = prs.find((p) => p && p.state === "OPEN");
  return { ok: true, state: n.state, title: n.title, pr: pr ? { kind: "pr", number: pr.number, repo: pr.repository && pr.repository.nameWithOwner } : null };
}

// readForge(refs, deadlineAt) -> (key) -> {ok: true, state, title, pr} | {ok: false, reason}.
function readForge(refs, deadlineAt) {
  const r = batchedGraphql(refs, { fields: FORGE_FIELDS, readNode: readForgeNode }, { deadlineAt });
  return (key) => (r.ok ? r.results[key] : r) || { ok: false, reason: "parse_failed" };
}

// readBoard(refs, homeRepo, deadlineAt) -> Promise of Map(key -> {held} | {reason}), one check-many per repository.
async function readBoard(refs, homeRepo, deadlineAt) {
  const byRepo = new Map();
  for (const ref of refs) {
    const k = ref.repo.toLowerCase();
    if (!byRepo.has(k)) byRepo.set(k, []);
    byRepo.get(k).push(ref);
  }
  const out = new Map();
  await Promise.all([...byRepo].map(async ([repoKey, list]) => {
    const all = (of) => { for (const ref of list) out.set(refKey(ref), of(ref)); };
    if (!repoKey.includes("/")) { all(() => ({ reason: "repo-unknown" })); return; }
    // --need above the number of issues: every one is judged.
    const args = [WIP_STATE, "check-many", "--need", String(list.length + 1), ...list.map((ref) => String(ref.number))];
    if (repoKey !== String(homeRepo).toLowerCase()) args.push("--repo", list[0].repo);
    const r = await proc.run("bash", args, { deadlineMs: Math.max(1, deadlineAt - Date.now()), encoding: "utf8" });
    const verdicts = new Map([...r.stdout.matchAll(/^([0-9]+)\t(same|other|none|unknown)\r?$/gm)].map((m) => [Number(m[1]), m[2]]));
    const stopped = /^STOP_REASON=([a-z-]+)\r?$/m.exec(r.stderr);
    const why = r.timedOut ? "timeout" : stopped ? stopped[1] : "read-failed";
    all(({ number }) => {
      const v = verdicts.get(number);
      if (v === undefined) return { reason: why };
      return v === "unknown" ? { reason: "unknown-holder" } : { held: v !== "none" };
    });
  }));
  return out;
}

// readSessions(homeRepo, text) -> {assigned: Set(key), reason: string|null}; reason: some session was not read.
function readSessions(homeRepo, text) {
  const { takeCensusDetail } = require(path.join(HOOKS, "lib", "session-census"));
  const { assignedIssuesOf } = require(path.join(HOOKS, "lib", "session-wait", "list"));
  const detail = takeCensusDetail({ budgetMs: CENSUS_MS });
  if (detail.unknown) return { assigned: new Set(), reason: text.sessions() };
  const assigned = new Set(detail.workflowSessions.flatMap((s) => assignedIssuesOf(s, homeRepo)).map((ref) => refKey(ref, homeRepo)));
  const broken = detail.workflowSessions.filter((s) => !s.readable).map((s) => s.sid.slice(0, 8));
  return { assigned, reason: broken.length > 0 ? text.session(broken.join(" ")) : null };
}

// byReason(refs, reasonOf, say, homeRepo) -> one text per distinct reason, naming its issues.
function byReason(refs, reasonOf, say, homeRepo) {
  const groups = new Map();
  for (const ref of refs) {
    const why = reasonOf(refKey(ref));
    if (why) groups.set(why, (groups.get(why) || []).concat(refDisplay(ref, homeRepo)));
  }
  return [...groups].map(([why, names]) => say(why, names.join(" ")));
}

// readIssues(tables, {homeRepo, lang}) -> Promise of {issues, unreadable}, the input of render.js.
async function readIssues(tables, { homeRepo, lang }) {
  const startedAt = Date.now();
  const text = REASONS[lang] || REASONS.english;
  const full = (ref) => ({ repo: resolveRepo(ref, homeRepo), number: ref.number });
  const unique = (refs) => [...new Map(refs.map((ref) => [refKey(ref), ref])).values()];
  const rows = unique(issuesOf(tables).map(full));
  const blockers = tables.flatMap((t) => t.waves).flatMap((w) => w.issues).flatMap((i) => i.blocked_by).map(full);
  const everything = unique(rows.concat(blockers));

  const boardRead = readBoard(rows, homeRepo, startedAt + TOTAL_MS);
  const sessions = readSessions(homeRepo, text);
  const forge = readForge(everything, startedAt + FORGE_MS);
  const board = await boardRead;

  const statusOf = (key) => {
    const f = forge(key);
    const b = board.get(key);
    if (f.ok && f.pr) return f.pr;
    if (sessions.assigned.has(key) || b.held) return { kind: "running" };
    return { kind: !f.ok || b.reason || sessions.reason ? "unknown" : "not-started" };
  };
  const issues = {};
  for (const key of everything.map((ref) => refKey(ref))) {
    const f = forge(key);
    issues[key] = { state: f.ok ? f.state : null, title: f.ok ? f.title : null };
  }
  for (const key of rows.map((ref) => refKey(ref))) issues[key].status = statusOf(key);

  const unreadable = [
    ...byReason(everything, (key) => { const f = forge(key); return f.ok ? null : f.reason; }, text.forge, homeRepo),
    ...byReason(rows, (key) => board.get(key).reason, text.board, homeRepo),
    ...(sessions.reason ? [sessions.reason] : []),
  ];
  return { issues, unreadable };
}

module.exports = { readSequence, readIssues };
