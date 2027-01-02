"use strict";
// `/pm-promote` and `/pm-demote` for the pm key writer (#3056), run inside the PM lock. The rule they keep is
// ./pml2.js; the record shape and the write order are docs/architecture/cross-session-messaging/pm-level.md.
//   promote(sid, args, now, ctx) / demote(sid, args, now, ctx) -> the writer result; a promote that takes the PM
//     from PML1 to PML2 returns delivery {route}, and the writer delivers the full duties (#3056 p3).
//   settle(pms, ctx) -> pms with every losing record written away (used by an ending /pm-remove too).

const S = require("./schema");
const scan = require("./scan");
const C = require("./writer-common");
const R = require("./pml2");
const N = require("./pml2-notify");
const host = require("./host-requests");
const { ROUTES } = require("./routes");

const { refuse, writePml2, WriteStop } = C;
const REPO_RE = /^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)?$/;

// parseArgs(cmd, args, home) -> {all, repos}: repos resolved to owner/repo; home null (an origin not on GitHub)
// takes owner/repo and --all only.
function parseArgs(cmd, args, home) {
  const tok = String(args || "").trim().split(/\s+/).filter(Boolean);
  const usage = `usage: /${cmd} [--repo <repo>]… | --all`;
  const refs = [];
  let all = false;
  for (let i = 0; i < tok.length; i++) {
    if (tok[i] === "--all") { all = true; continue; }
    if (tok[i] !== "--repo" || !REPO_RE.test(tok[i + 1] || "")) refuse(usage);
    refs.push(tok[++i]);
  }
  if (all && refs.length) refuse(`--repo and --all cannot be combined; ${usage}`);
  if (all) return { all, repos: [] };
  if (!home && refs.length === 0) refuse(`this checkout's origin is not a GitHub repo, so the home repo is unknown; name it as /${cmd} --repo <owner/repo>.`);
  const repos = [];
  for (const ref of refs.length ? refs : [home]) {
    if (!home && !ref.includes("/")) refuse(`this checkout's origin is not a GitHub repo, so the owner of ${ref} is unknown; write it as owner/${ref}.`);
    const repo = S.resolveRepo({ repo: ref }, home);
    if (!repos.some((x) => R.lc(x) === R.lc(repo))) repos.push(repo);
  }
  return { all, repos };
}

function ownPm(sid, cmd, entries) {
  const own = C.rawOf(sid);
  if (!S.hasPmMark(own)) refuse(`/${cmd} needs a PM session; start one with /pm-init.`);
  const name = S.nameOf(own.pm);
  if (!S.isActivePm(own)) refuse(`the PM ${name} is archived; an archived PM takes no change.`);
  if (!scan.isCurrentGeneration(sid, entries)) {
    const cur = scan.currentOf(S.pmKeyOf(own.pm), entries);
    refuse(`this session is an old generation of ${name}; the current one is session ${cur ? cur.session_id : "(unknown)"}. Run it there.`);
  }
  if (typeof own.pm.id !== "string" || !own.pm.id) refuse(`the PM ${name} has no PM id yet; run \`node bin/pm-state migrate-ids\`, then retry.`);
  return own.pm;
}

// withPml2(p, pml2) -> the listed PM p as it reads after its pml2 key becomes pml2 (an in-memory view).
const withPml2 = (p, pml2) => Object.assign({}, p, { pm: pml2 ? { ...C.withoutPml2(p.pm), pml2 } : C.withoutPml2(p.pm) });

// tellPml1(sid) — a PM a promote dropped to PML1 is told so with its next reinject, after any duties still queued
// (append). Fail-open: the dropped PM's own next session start states its level anyway.
function tellPml1(sid) {
  try { require("../lib/pm-instructions/continuation").enqueue(sid, [R.PML1_NOW], { mode: "append", tag: { kind: "level-notice", level: "pml1" } }); } catch (_) { /* fail-open */ }
}

function settle(pms, ctx) {
  const losers = R.losersOf(pms);
  for (const l of losers) writePml2(l.session_id, l.id, l.pml2, ctx, { route: ROUTES.promoteLoser });
  const by = new Map(losers.map((l) => [l.session_id, l.pml2]));
  return pms.map((p) => (by.has(p.session_id) ? withPml2(p, by.get(p.session_id)) : p));
}

const recOf = (p) => {
  const r = p && p.pm && p.pm.pml2;
  return r ? { repos: (r.repos || []).map((x) => ({ repo: x.repo, at: x.at })), all: r.all ? { at: r.all.at, excluded: (r.all.excluded || []).slice() } : null } : null;
};
const isEmpty = (r) => !r || (r.repos.length === 0 && !r.all);
const has = (list, repo) => list.some((x) => R.lc(x) === R.lc(repo));

// without(r, repos) -> {pml2, lost}: r with repos taken out (explicit records dropped, the mark excluding them).
function without(r, repos) {
  const lost = [];
  const next = { repos: r.repos.filter((x) => !has(repos, x.repo)), all: r.all };
  for (const repo of repos) {
    const explicit = r.repos.some((x) => R.lc(x.repo) === R.lc(repo));
    const marked = r.all && !has(r.all.excluded, repo);
    if (marked) next.all = { at: r.all.at, excluded: next.all.excluded.concat([repo]) };
    if (explicit || marked) lost.push(repo);
  }
  return { pml2: isEmpty(next) ? null : next, lost };
}

const minAt = (r) => Math.min(...r.repos.map((x) => R.msOf(x.at)).concat(r.all ? [R.msOf(r.all.at)] : []));
const labelOf = (p) => `${p.name} (${p.id})`;
const scopeLine = (r) => (r ? `pml2_repos=${r.repos.map((x) => x.repo).join(",") || "-"}${r.all ? ` all=yes excluded=${r.all.excluded.join(",") || "-"}` : ""}` : "pml2_repos=- (PML1)");

function stopped(cmd, args, e, stripped) {
  const who = stripped.length ? ` Already stripped (each holds an unread notice): ${stripped.map(labelOf).join(", ")}.` : " No other PM was changed.";
  return { block: `[pm-session] /${cmd} stopped before its own record was written: ${e.message}.${who} Ask the user to type /${cmd}${args ? ` ${args}` : ""} again to finish.` };
}

function begin(sid, cmd, args, ctx) {
  const home = ctx.forgeKind === "github" ? ctx.home : null;
  const want = parseArgs(cmd, args, home);
  const entries = C.readablePmEntries();
  const pm = ownPm(sid, cmd, entries);
  const pms = scan.listActivePms(entries);
  const me = pms.find((p) => p.session_id === sid);
  return { want, pm, pms, me };
}

function promote(sid, args, now, ctx) {
  const { want, pms, me } = begin(sid, "pm-promote", args, ctx);
  const all = [];
  for (const p of pms) { const r = recOf(p); if (r) { all.push(...r.repos.map((x) => R.msOf(x.at))); if (r.all) all.push(R.msOf(r.all.at)); } }
  const at = new Date(Math.max(Date.parse(now), ...all.filter(Number.isFinite).map((t) => t + 1))).toISOString();
  const by = { id: me.id, name: me.name };
  const stripped = [];
  const before = R.levelOf(me.id, pms);
  let ownRec;
  let after;
  try {
    const settled = settle(pms, ctx);
    const plan = [];
    for (const p of settled) {
      const r = recOf(p);
      if (p.id === me.id || isEmpty(r)) continue;
      const s = want.all ? { pml2: null, lost: null } : without(r, want.repos);
      if (s.lost && s.lost.length === 0) continue;
      plan.push({ p, s, order: minAt(r) });
    }
    plan.sort((a, b) => a.order - b.order || (a.p.id < b.p.id ? -1 : 1));
    const mine = recOf(settled.find((p) => p.id === me.id)) || { repos: [], all: null };
    if (want.all) ownRec = { repos: [], all: { at, excluded: [] } };
    else {
      const repos = mine.repos.filter((x) => !has(want.repos, x.repo)).concat(want.repos.map((repo) => ({ repo, at })));
      const allRec = mine.all ? { at: mine.all.at, excluded: mine.all.excluded.filter((x) => !has(want.repos, x)) } : null;
      ownRec = { repos, all: allRec };
    }
    const next = new Map(plan.map(({ p, s }) => [p.id, s.pml2]));
    const world = settled.map((p) => (p.id === me.id ? withPml2(p, ownRec) : next.has(p.id) ? withPml2(p, next.get(p.id)) : p));
    after = R.levelOf(me.id, world);
    for (const { p, s } of plan) {
      const dropped = R.levelOf(p.id, settled) === "pml2" && R.levelOf(p.id, world) === "pml1";
      const notice = Object.assign(N.lostNotice(by, at, s.lost), dropped ? { level: "pml1" } : {});
      writePml2(p.session_id, p.id, s.pml2, ctx, { route: ROUTES.promoteLoser, notice });
      stripped.push(p);
      N.mail(p.id, notice);
      if (dropped) tellPml1(p.session_id);
    }
    const raised = before === "pml1" && after === "pml2";
    host.ask(ctx.hostSlot, { op: "promote", pm_id: me.id, level: "pml2", at: now }, () => host.targetOfPromote(want));
    writePml2(sid, me.id, ownRec, ctx, { route: raised ? ROUTES.promotePml2 : ROUTES.promoteOnPml2 });
    host.confirm(ctx.hostSlot);
  } catch (e) {
    if (e instanceof C.Refusal) throw e;
    return stopped("pm-promote", args, e, stripped);
  }
  const pm = { ...me.pm, pml2: ownRec };
  const extra = [scopeLine(ownRec), `stripped=${stripped.map(labelOf).join(", ") || "-"}`];
  const notice = `[pm-session] /pm-promote ${me.name}: PML2 of ${want.all ? "all repos" : want.repos.join(" ")}`;
  // The losers' stale names reach the user from this, the winning side (S4).
  const out = require("./stale-name-notice").withStaleNotice({ context: C.note("promote", pm, extra, ctx.home), notice }, stripped.map((p) => p.session_id));
  return before === "pml1" && after === "pml2" ? Object.assign(out, { delivery: { route: ROUTES.promotePml2 } }) : out;
}

function demote(sid, args, now, ctx) {
  const { want, pms, me } = begin(sid, "pm-demote", args, ctx);
  const loser = R.losersOf(pms).find((l) => l.id === me.id);
  const settledMine = recOf(loser ? { pm: { pml2: loser.pml2 } } : me);
  if (want.all && isEmpty(settledMine)) refuse(`the PM ${me.name} is no PML2 of any repo; there is nothing to demote.`);
  let next = null;
  if (!want.all) {
    const out = want.repos.filter((repo) => isEmpty(settledMine) || !R.candidateOf({ id: me.id, pm: { pml2: settledMine } }, repo));
    if (out.length) refuse(`the PM ${me.name} is not the PML2 of ${out.join(" ")}; its scope: ${scopeLine(settledMine)}.`);
    next = without(settledMine, want.repos).pml2;
  }
  let world;
  try {
    world = settle(pms, ctx);
    writePml2(sid, me.id, next, ctx, { route: ROUTES.demote });
  } catch (e) {
    if (e instanceof C.Refusal) throw e;
    return stopped("pm-demote", args, e, []);
  }
  const left = want.all ? "all repos the PM covered" : want.repos.join(" ");
  const pm = withPml2(me, next).pm;
  const dropped = R.levelOf(me.id, pms) === "pml2" && R.levelOf(me.id, world.map((p) => (p.id === me.id ? withPml2(p, next) : p))) === "pml1";
  const note = C.note("demote", pm, [scopeLine(next), `no_pml2_now=${left}`], ctx.home);
  return { context: dropped ? `${note}\n${R.PML1_NOW}` : note, notice: `[pm-session] /pm-demote ${me.name}: ${left} now has no PML2` };
}

// wonRepos(id, pms) -> the repos the PM is PML2 of, for an ending /pm-remove's note.
function wonRepos(id, pms) {
  const r = recOf(pms.find((p) => p.id === id));
  if (!r) return [];
  const out = r.repos.filter((x) => { const w = R.pml2Of(x.repo, pms); return w && w.id === id; }).map((x) => x.repo);
  const top = R.topMark(pms);
  if (r.all && top && top.id === id) out.push(`every repo but ${r.all.excluded.join(",") || "none"}`);
  return out;
}

module.exports = { promote, demote, settle, wonRepos, WriteStop };
