"use strict";
// The completion report records of a sender session (#2944), read only: the current final-report-env.json and the
// ones archived per finished cycle. Used by `pm-notify delivery`, `pm-notify next-tasks` and the session-close record.
//   delivery --issue <ref> --session <sid> [--pr <PR>]  DELIVERY=confirmed PR= | hold REASON= | ask REASON= and CANDIDATE= lines
//                                                      (hold adds PART=<n>/<total> while release parts are left, #2581)
//   next-tasks --session <sid> [--pr <PR>]              NEXT_TASKS=found and item lines | none | unknown REASON=
// Exit 0 = a verdict, 1 = the sender session has no readable state, 2 = a usage error. An unreadable record is
// never taken for "none" or "confirmed".

const fs = require("fs");
const path = require("path");
const C = require("./common");
const { parsePr, prKey, samePr, prStatesOf } = require("./pr-state");
const { batchedGraphql, refKey } = require("../forge-issue-links");
const { notesFileOf } = require("../../worktree-notes-triage/resolve");
const { compressNotesSections } = require("../../render-final-report/notes");
const { getSessionControlDir, assertRealControlDir } = require(path.join(C.HOOKS, "workflow-state", "state-io", "control-dir"));
const { ARCHIVE_DIRNAME } = require(path.join(C.HOOKS, "workflow-state", "cycle-state"));
const { toWindowsPath } = require(path.join(C.HOOKS, "lib", "branch-diff"));
const P = require(path.join(C.HOOKS, "workflow-state", "release-parts"));

const ENV_NAME = "final-report-env.json";
const READ_BUDGET_MS = 15000;
const SUMMARY_MAX_CHARS = 1200;
const LINKED = "number closedByPullRequestsReferences(first:50, includeClosedPrs:true){nodes{number repository{nameWithOwner}}}";

const isMissing = (e) => e.code === "ENOENT" || e.code === "ENOTDIR";
const strip = (s) => String(s || "").replace(/[\p{Cc}\u2028\u2029]/gu, "");
const uniquePrs = (prs) => [...new Map(prs.map((p) => [prKey(p), p])).values()];

// prsOf(env) -> the PRs of a round: PR_URL first, then the siblings that have one. Throws on a value it cannot read.
function prsOf(env) {
  const siblings = env.SIBLING_REPOS_JSON ? JSON.parse(env.SIBLING_REPOS_JSON) : [];
  return uniquePrs((env.PR_URL ? [parsePr(env.PR_URL)] : [])
    .concat(siblings.filter((s) => s.pr_number).map((s) => parsePr(`${s.repo}#${s.pr_number}`))));
}

// roundsOf(sid) -> [{current, env, prs} | {current, unreadable: reason}], newest first.
function roundsOf(sid) {
  const rounds = [];
  const add = (current, fn) => { try { fn(); } catch (e) { if (!isMissing(e)) rounds.push({ current, unreadable: e.message }); } };
  const read = (dir, current) => add(current, () => {
    const env = JSON.parse(fs.readFileSync(path.join(dir, ENV_NAME), "utf8"));
    if (!C.isObj(env)) throw new Error(`${ENV_NAME} is not an object`);
    rounds.push({ current, env, prs: prsOf(env) });
  });
  add(true, () => {
    const dir = getSessionControlDir(sid);
    if (!assertRealControlDir(dir)) return;
    read(dir, true);
    add(false, () => {
      const archive = path.join(dir, ARCHIVE_DIRNAME);
      const cycles = fs.readdirSync(archive).filter((n) => /^[0-9]+$/.test(n)).sort((a, b) => Number(b) - Number(a));
      for (const n of cycles) read(path.join(archive, n), false);
    });
  });
  return rounds;
}

// partRoundsOf(sid, view) -> roundsOf(sid), with every release part of the current issue marked `part` and first. An
// inherited session holds no archive, so a part no round names is taken from its event.
function partRoundsOf(sid, view) {
  const rounds = roundsOf(sid);
  if (!view || view.total < 1) return rounds;
  for (const { part, env } of view.delivered) {
    const pr = parsePr(env.PR_URL);
    const known = rounds.filter((r) => !r.unreadable && r.prs.some((p) => samePr(p, pr)));
    for (const r of known) r.part = part;
    if (known.length === 0) rounds.push({ current: false, env, prs: prsOf(env), part });
  }
  const now = rounds.find((r) => r.current);
  if (now) now.part = view.total + 1;
  return rounds.sort((a, b) => (b.part || 0) - (a.part || 0));
}

// pickRound(rounds, pr, notes) -> {index} of the round asked for, or {reason}; notes are the sender's notifications.
// The release parts of one issue are one delivery, so several of them raise no question.
function pickRound(rounds, pr, notes) {
  if (rounds.length === 0) return { reason: "no-completion-report" };
  if (pr) {
    const index = rounds.findIndex((r) => r.unreadable || r.prs.some((p) => samePr(p, pr)));
    if (index < 0) return { reason: "round-unknown" };
    return rounds[index].unreadable ? { reason: "record-unreadable" } : { index };
  }
  if (rounds.some((r) => r.unreadable)) return { reason: "record-unreadable" };
  const own = rounds.filter((r, i) => i === 0 || r.part);
  const outside = notes.map(C.prOf).some((p) => p && !own.some((r) => r.prs.some((q) => samePr(p, q))));
  return rounds.length > own.length || outside ? { reason: "round-unknown" } : { index: 0 };
}

// notesFile(round) -> the path of the round's notes copy, null when refused, "" when the round names none.
function notesFile(round) {
  const raw = round.env.NOTES_BACKUP_PATH;
  return raw ? notesFileOf(toWindowsPath(raw)) : "";
}

// openTasks(rounds, index) -> {lines} of the open Next Tasks of that round ([] when it has none), or {reason}.
function openTasks(rounds, index) {
  const file = notesFile(rounds[index]);
  if (file === "") return { reason: "notes-gone" };
  if (file === null) return { reason: "notes-unreadable" };
  if (rounds.slice(0, index).some((r) => !r.unreadable && notesFile(r) === file)) return { reason: "notes-overwritten" };
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch (e) { return { reason: isMissing(e) ? "notes-gone" : "notes-unreadable" }; }
  if (!/^## NextTasks\s*$/m.test(text)) return { reason: "notes-unreadable" };
  const { NextTasks } = compressNotesSections(text, { backupPath: file });
  // A continuation line keeps an indent of spaces, so its text never starts an output line.
  return { lines: NextTasks === "(none)" ? [] : NextTasks.split("\n").map((l) => (/^\s/.test(l) ? `  ${strip(l.trim())}` : strip(l))) };
}

// summaryOf(rounds, index) -> the text a session-close notification carries about that round.
// lang-check: ignore -- the Japanese labels are notification text.
function summaryOf(rounds, index) {
  const { env, prs } = rounds[index];
  const tasks = openTasks(rounds, index);
  const none = tasks.reason ? `不明(${tasks.reason})` : "なし";
  const text = [
    `PR: ${prs.map(C.prText).join(", ") || "なし"}`, `題名: ${strip(env.PR_TITLE)}`, `結果: ${strip(env.PR_STATE)}`,
  ].concat(tasks.lines && tasks.lines.length > 0 ? ["Next Tasks:", ...tasks.lines] : [`Next Tasks: ${none}`]).join("\n");
  const chars = [...text];
  if (chars.length <= SUMMARY_MAX_CHARS) return text;
  return `${chars.slice(0, SUMMARY_MAX_CHARS).join("").trimEnd()}\n続きは \`pm-notify next-tasks\``;
}

// currentCompletion(sid) -> {pr?, summary} of the current round, or {reason} when it is absent or unreadable.
function currentCompletion(sid) {
  const rounds = roundsOf(sid);
  const index = rounds.findIndex((r) => r.current);
  if (index < 0) return { reason: "no completion report of the current round" };
  if (rounds[index].unreadable) return { reason: `the completion report cannot be read: ${rounds[index].unreadable}` };
  const out = { summary: summaryOf(rounds, index) };
  if (rounds[index].env.PR_URL) out.pr = rounds[index].prs[0];
  return out;
}

// senderNotes(sid) -> the notifications of the sender session; exit 1 when it has no readable state.
function senderNotes(sid) {
  let st = null;
  let why = "it has no workflow state";
  try { if (C.io.SESSION_ID_VALID_RE.test(sid)) st = C.io.readRawState(sid); } catch (e) { why = e.message; }
  if (!st) C.fail(1, `session ${sid} cannot be read: ${why}`, ["REASON=session-unreadable"]);
  return C.readNotes(sid).notes.filter(C.isObj);
}

// candidateLines(ref, prs, deadlineAt) -> one CANDIDATE line per PR of prs and per PR linked to the issue.
function candidateLines(ref, prs, deadlineAt) {
  const read = (node) => {
    const refs = node.closedByPullRequestsReferences;
    if (!refs || !Array.isArray(refs.nodes)) return { ok: false, reason: "parse_failed" };
    return { ok: true, prs: refs.nodes.map((n) => ({ repo: n.repository.nameWithOwner, number: n.number })) };
  };
  const r = batchedGraphql([ref], { fields: LINKED, readNode: read }, { deadlineAt });
  const linked = r.ok ? r.results[C.keyOf(ref)] : r;
  const all = uniquePrs(prs.concat(linked.ok ? linked.prs : []));
  const states = prStatesOf(all, { deadlineAt });
  const lines = all.map((p) => {
    const st = states[refKey(p.repo, p.number)];
    return `CANDIDATE=${C.prText(p)} STATE=${typeof st === "string" ? st : "unread"}`;
  });
  return linked.ok ? lines : lines.concat([`LINKED_PRS=unread REASON=${linked.reason}`]);
}

function delivery(argv) {
  const o = C.parseFlags(argv, ["issue", "session", "pr"]);
  if (!o.issue || !o.session) C.fail(2, "usage: delivery --issue <ref> --session <sid> [--pr <PR>]", ["REASON=usage"]);
  const asked = o.pr === undefined ? null : parsePr(o.pr);
  const ref = C.refOf(o.issue);
  const notes = senderNotes(o.session);
  const hold = (reason) => [`DELIVERY=hold REASON=${reason}`];
  const state = C.io.readState(o.session);
  if (P.hasUnreleasedParts(state)) return [...hold("no-completion-report"), `PART=${P.currentPart(state)}/${P.totalParts(state)}`];
  const rounds = partRoundsOf(o.session, P.releasePartsOf(state));
  const deadlineAt = Date.now() + READ_BUDGET_MS;
  const ask = (reason) => {
    const prs = rounds.flatMap((r) => r.prs || []).concat(notes.map(C.prOf).filter(Boolean));
    return [`DELIVERY=ask REASON=${reason}`].concat(candidateLines(ref, prs, deadlineAt));
  };

  const got = pickRound(rounds, asked, notes);
  if (got.reason === "record-unreadable") return ask(got.reason);
  if (got.reason && asked) {
    // Reported once, and only its record is gone: waiting for a report would never end.
    const reported = notes.some((n) => n.point === "session-close" && samePr(C.prOf(n), asked));
    return reported ? ask("round-unknown") : hold("no-completion-report");
  }
  if (got.reason) return got.reason === "no-completion-report" ? hold(got.reason) : ask(got.reason);

  const { prs } = rounds[got.index];
  if (!asked && prs.length !== 1) return ask(prs.length === 0 ? "no-pr" : "several-prs");
  const pr = asked ? prs.find((p) => samePr(p, asked)) : prs[0];
  const prState = prStatesOf([pr], { deadlineAt })[refKey(pr.repo, pr.number)];
  if (typeof prState !== "string") return hold("pr-state-unread");
  return prState === "MERGED" ? [`DELIVERY=confirmed PR=${C.prText(pr)}`] : hold("pr-not-merged");
}

function nextTasks(argv) {
  const o = C.parseFlags(argv, ["session", "pr"]);
  if (!o.session) C.fail(2, "usage: next-tasks --session <sid> [--pr <PR>]", ["REASON=usage"]);
  const asked = o.pr === undefined ? null : parsePr(o.pr);
  const notes = senderNotes(o.session);
  const rounds = roundsOf(o.session);
  const got = pickRound(rounds, asked, notes);
  const tasks = got.reason ? got : openTasks(rounds, got.index);
  if (tasks.reason) return [`NEXT_TASKS=unknown REASON=${tasks.reason}`];
  return tasks.lines.length > 0 ? ["NEXT_TASKS=found", ...tasks.lines] : ["NEXT_TASKS=none"];
}

module.exports = { delivery, nextTasks, currentCompletion };
