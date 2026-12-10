"use strict";
// The PML2 selection rule (#3056), pure over scan.listActivePms elements; the docs own the rule's prose
// (docs/architecture/cross-session-messaging/pm-level.md).
//   pml2Of(repo, pms) -> the element that is repo's PML2, or null.
//   levelOf(id, pms) -> "pml2" | "pml1".
//   losersOf(pms) -> [{session_id, id, pml2}] for every PM whose record the settle changes (pml2 null: drop the key).
//   scopeOf(pm) -> {repos, all, excluded} of a raw pm record, for the readers' facts.

const lc = (s) => String(s).toLowerCase();
const msOf = (at) => {
  const t = Date.parse(at);
  return Number.isNaN(t) ? -Infinity : t;
};
// beats(a, b) — a and b are {at, id}: the later time wins, an equal time goes to the larger id.
const beats = (a, b) => msOf(a.at) > msOf(b.at) || (msOf(a.at) === msOf(b.at) && a.id > b.id);

function recordOf(p) {
  const r = p && p.pm && p.pm.pml2;
  if (!r || typeof r !== "object" || typeof p.id !== "string" || !p.id) return null;
  const repos = (Array.isArray(r.repos) ? r.repos : []).filter((x) => x && typeof x.repo === "string");
  const all = r.all && typeof r.all === "object" ? { at: r.all.at, excluded: Array.isArray(r.all.excluded) ? r.all.excluded.map(String) : [] } : null;
  return { repos, all };
}

// candidateOf(p, repo) -> {at, id, via: "explicit"|"mark"} when p is a candidate for repo, else null.
function candidateOf(p, repo) {
  const r = recordOf(p);
  if (!r) return null;
  const key = lc(repo);
  const ex = r.repos.find((x) => lc(x.repo) === key);
  if (ex) return { at: ex.at, id: p.id, via: "explicit" };
  if (r.all && !r.all.excluded.some((x) => lc(x) === key)) return { at: r.all.at, id: p.id, via: "mark" };
  return null;
}

function pml2Of(repo, pms) {
  let best = null;
  let bestC = null;
  for (const p of pms || []) {
    if (p.archived) continue;
    const c = candidateOf(p, repo);
    if (c && (!bestC || beats(c, bestC))) { best = p; bestC = c; }
  }
  return best;
}

// topMark(pms) -> the {at, id} of the mark no other mark beats, or null.
function topMark(pms) {
  let top = null;
  for (const p of pms || []) {
    const r = p.archived ? null : recordOf(p);
    if (r && r.all && (!top || beats({ at: r.all.at, id: p.id }, top))) top = { at: r.all.at, id: p.id };
  }
  return top;
}

function levelOf(id, pms) {
  const me = (pms || []).find((p) => p.id === id && !p.archived);
  const r = me ? recordOf(me) : null;
  if (!r) return "pml1";
  if (r.all) {
    const top = topMark(pms);
    if (top && top.id === id) return "pml2";
  }
  return r.repos.some((x) => { const w = pml2Of(x.repo, pms); return w && w.id === id; }) ? "pml2" : "pml1";
}

// universeOf(pms) -> Map<lowercase repo, first spelling> of every repo a record or an exclusion names.
function universeOf(pms) {
  const out = new Map();
  for (const p of pms) {
    const r = recordOf(p);
    if (!r) continue;
    for (const x of r.repos) if (!out.has(lc(x.repo))) out.set(lc(x.repo), x.repo);
    for (const x of r.all ? r.all.excluded : []) if (!out.has(lc(x))) out.set(lc(x), x);
  }
  return out;
}

// settledOf(p, pms, U, top) -> {pml2, changed}: p's record with every losing part removed and no winning one lost.
function settledOf(p, pms, U, top) {
  const r = recordOf(p);
  const winsVia = (repo) => { const w = pml2Of(repo, pms); return w && w.id === p.id; };
  const repos = r.repos.filter((x) => winsVia(x.repo)).map((x) => ({ repo: x.repo, at: x.at }));
  let changed = repos.length !== r.repos.length;
  let all = null;
  const own = new Set(r.repos.map((x) => lc(x.repo)));
  if (r.all && top && top.id !== p.id) {
    changed = true;
    for (const [key, repo] of U) if (!own.has(key) && winsVia(repo)) repos.push({ repo, at: r.all.at });
  } else if (r.all) {
    const excluded = r.all.excluded.slice();
    // A repo the mark wins keeps a record naming it, so dropping the losers' records never makes it unnamed.
    for (const [key, repo] of U) {
      if (excluded.some((x) => lc(x) === key)) continue;
      if (!winsVia(repo)) excluded.push(repo);
      else if (!own.has(key)) repos.push({ repo, at: r.all.at });
      else continue;
      changed = true;
    }
    all = { at: r.all.at, excluded };
  }
  return { pml2: repos.length === 0 && !all ? null : { repos, all }, changed };
}

function losersOf(pms) {
  const live = (pms || []).filter((p) => !p.archived);
  const U = universeOf(live);
  const top = topMark(live);
  const out = [];
  for (const p of live) {
    if (!recordOf(p)) continue;
    const s = settledOf(p, live, U, top);
    if (s.changed) out.push({ session_id: p.session_id, id: p.id, pml2: s.pml2 });
  }
  return out;
}

function scopeOf(pm) {
  const r = recordOf({ id: "x", pm });
  if (!r) return { repos: [], all: false, excluded: [] };
  return { repos: r.repos.map((x) => x.repo), all: Boolean(r.all), excluded: r.all ? r.all.excluded : [] };
}

// The sentence a PM that drops from PML2 to PML1 reads, on its own demote and on the lost notice of another's promote.
const PML1_NOW = "PML2 duties no longer apply: you are PML1 now (level=pml1); follow only the PM session duties.";

module.exports = { pml2Of, levelOf, losersOf, scopeOf, topMark, candidateOf, beats, msOf, lc, PML1_NOW };
