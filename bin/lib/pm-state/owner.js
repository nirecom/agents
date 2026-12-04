"use strict";
// `bin/pm-state owner --issue <ref>` (#2941, #2942, #3205): issue -> the PM that owns it, read from the PM states
// only: the active PMs that list the issue, else (GitHub) the active PMs that list its nearest held ancestor
// (meta or not). Four answers per ref:
//   {ok:true, owner:{id, name, session_id}}   one PM
//   {ok:true, owner:null}                     nobody (an ended PM holds nothing)
//   {ok:false, reason}                        undecidable (an unread PM state, an unread chain)
//   {ok:false, reason:"several-holders: <ids>", several:[owner…]}   more than one PM; ok:false so a reader
//                                             that ignores several fails closed.

const path = require("path");
const links = require("../forge-issue-links");

const DEFAULT_TIMEOUT_MS = 15000;
const HOOKS = path.join(__dirname, "..", "..", "..", "hooks");

const ownerOf = (p) => ({ id: p.id, name: p.name, session_id: p.session_id });
const keyOf = (ref) => links.refKey(ref.repo, ref.number);

// answerOf(pms) -> the answer for the active PMs holding one issue (or its nearest held ancestor).
function answerOf(pms) {
  if (pms.length === 0) return { ok: true, owner: null };
  if (pms.length === 1) return { ok: true, owner: ownerOf(pms[0]) };
  return { ok: false, reason: `several-holders: ${pms.map((p) => p.id || p.name).join(",")}`, several: pms.map(ownerOf) };
}

// chainsOf(refs, ctx, timeoutMs) -> {ok:true, results:{[refKey]: {ok, chain|reason}}} | {ok:false, reason}: one batch.
function chainsOf(refs, ctx, timeoutMs) {
  const deadlineAt = Date.now() + timeoutMs;
  if (!ctx.fetchAncestorChains && ctx.ancestry && typeof ctx.ancestry.chainOf === "function") {
    ctx.ancestry.prefetch(refs);
    return { ok: true, results: Object.fromEntries(refs.map((r) => [keyOf(r), ctx.ancestry.chainOf(r)])) };
  }
  const fetch = ctx.fetchAncestorChains || links.fetchAncestorChains;
  try { return fetch(refs, { deadlineAt, spawnSync: ctx.spawnSync }) || { ok: false, reason: "gh_exec_failed" }; } catch (_) {
    return { ok: false, reason: "gh_exec_failed" };
  }
}

const forgeKind = (ctx) => (typeof ctx.forgeKind === "string" ? ctx.forgeKind : require("../forge-kind").forgeKindOf({ cwd: process.cwd() }));

// resolveOwnersBatch(refs, ctx) -> {ok:true, answers:[one of the four per ref, in input order]} | {ok:false, reason}
// when the one chain read failed as a whole. ctx: {report?, entries?, scan?, homeRepo?, timeoutMs?, spawnSync?,
// fetchAncestorChains?, ancestry?, forgeKind?}; without report the PM states are read again (entries are not enough:
// they drop the unread files). refs are repo-resolved.
function resolveOwnersBatch(refs, ctx) {
  const c = ctx || {};
  const scan = c.scan || require(path.join(HOOKS, "pm-session", "scan"));
  const S = require(path.join(HOOKS, "pm-session", "schema"));
  const report = c.report || scan.listPmFilesReport();
  if (report.unreadable.length > 0) {
    return { ok: true, answers: refs.map(() => ({ ok: false, reason: `pm-state-unreadable: ${report.unreadable[0]}` })) };
  }
  const active = scan.listActivePms(report.entries);
  if (active.length === 0) return { ok: true, answers: refs.map(() => ({ ok: true, owner: null })) };
  const holdersOf = (ref) => active.filter((p) => p.issues.some((i) => S.sameIssue(i, ref, c.homeRepo)));
  const answers = refs.map((ref) => {
    const direct = holdersOf(ref);
    return direct.length > 0 ? answerOf(direct) : null;
  });
  const rest = refs.filter((_, i) => answers[i] === null);
  if (rest.length === 0) return { ok: true, answers };
  if (!require("../forge-kind").walksSubIssueParents(forgeKind(c))) return { ok: true, answers: answers.map((a) => a || { ok: true, owner: null }) };
  const r = chainsOf(rest, c, Number.isFinite(c.timeoutMs) ? c.timeoutMs : DEFAULT_TIMEOUT_MS);
  if (!r.ok) return { ok: false, reason: r.reason || "gh_exec_failed" };
  return {
    ok: true,
    answers: refs.map((ref, i) => {
      if (answers[i]) return answers[i];
      const ch = r.results && r.results[keyOf(ref)];
      if (!ch || !ch.ok) return { ok: false, reason: (ch && ch.reason) || "issue_not_found" };
      for (const step of ch.chain) {
        const held = holdersOf({ number: step.number, repo: step.repo });
        if (held.length > 0) return answerOf(held);
      }
      return { ok: true, owner: null };
    }),
  };
}

// resolveOwners(refs, ctx) -> resolveOwnersBatch flattened: a whole failure gives every ref the same answer.
function resolveOwners(refs, ctx) {
  const b = resolveOwnersBatch(refs, ctx);
  return b.ok ? b.answers : refs.map(() => ({ ok: false, reason: b.reason }));
}

// resolveOwner(ref, ctx) -> the one-ref resolveOwners.
const resolveOwner = (ref, ctx) => resolveOwners([ref], ctx)[0];

module.exports = { DEFAULT_TIMEOUT_MS, resolveOwner, resolveOwners, resolveOwnersBatch };
