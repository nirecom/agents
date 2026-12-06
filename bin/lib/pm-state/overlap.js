"use strict";
// The range-overlap check of /pm-init and /pm-add (#2941, #3180): the only place that builds the reason an
// assignment is refused. An add may not be, be under, or be over a held issue (meta or not), nor under
// another add. Only ancestor chains are read; descendants are never enumerated.

const { nextActionOf, RETRYABLE } = require("../forge-failure");
const { refDisplay } = require("../../../hooks/lib/issue-identity");

const label = (ref) => (ref && typeof ref === "object" ? `${ref.repo ? ref.repo : ""}#${ref.number}` : String(ref));
const keyOf = (ref) => `${String(ref.repo).toLowerCase()}#${Number(ref.number)}`;

// findOverlapBoth(adds, held, chainOf) -> {ok:true}
//   | {ok:false, kind:"overlap", ref, other, relation:"up"|"down"|"among", holder?:{id, name, session_id, own}}
//   | {ok:false, kind:"unresolvable"|"unverified", ref, reason, ancestor?}.
// held: [{issue, id, name, own, session_id?}] of every active PM, the caller's own included. chainOf(ref) ->
// {ok:true, chain:[{number, repo}]} (ancestors, nearest first, meta or not) | {ok:false, reason, retryable?}.
// Up: a held issue is an ancestor of (or is) an add. Down: an add is an ancestor of a held issue. Among: one
// add is an ancestor of another. Priority: any overlap, else any non-retryable failure, else any retryable one.
function findOverlapBoth(adds, held, chainOf) {
  const mine = Array.isArray(adds) ? adds : [];
  const hs = Array.isArray(held) ? held : [];
  let unresolvable = null;
  let unverified = null;
  const chains = new Map();
  const read = (ref) => {
    const k = keyOf(ref);
    if (!chains.has(k)) {
      let c;
      try { c = chainOf(ref); } catch (_) { c = null; }
      if (!c || !c.ok) {
        const reason = (c && c.reason) || "issue_not_found";
        const retryable = c && typeof c.retryable === "boolean" ? c.retryable : RETRYABLE.has(reason);
        if (!retryable && !unresolvable) unresolvable = { ok: false, kind: "unresolvable", ref, reason, ancestor: (c && c.ancestor) || null };
        if (retryable && !unverified) unverified = { ok: false, kind: "unverified", ref, reason };
        chains.set(k, null);
      } else chains.set(k, new Set(c.chain.map(keyOf)));
    }
    return chains.get(k);
  };
  const holderOf = (h) => ({ id: h.id, name: h.name, session_id: h.session_id || null, own: Boolean(h.own) });
  for (const a of mine) {
    const up = read(a);
    for (const h of hs) {
      if (keyOf(h.issue) === keyOf(a) || (up && up.has(keyOf(h.issue)))) return { ok: false, kind: "overlap", ref: a, other: h.issue, relation: "up", holder: holderOf(h) };
    }
    for (const b of mine) {
      if (b !== a && up && up.has(keyOf(b))) return { ok: false, kind: "overlap", ref: a, other: b, relation: "among" };
    }
  }
  for (const h of hs) {
    const below = read(h.issue);
    if (!below) continue;
    for (const a of mine) {
      if (below.has(keyOf(a))) return { ok: false, kind: "overlap", ref: a, other: h.issue, relation: "down", holder: holderOf(h) };
    }
  }
  return unresolvable || unverified || { ok: true };
}

// show(ref, home) -> the user-facing form (#3026): a ref of home as #N, another repo's in full.
const show = (ref, home) => (ref && typeof ref === "object" ? refDisplay(ref, home) : String(ref));

// unresolvableExit(reason, ancestor?, home?) -> the way out of a range that cannot be checked (shared with set-sequence).
function unresolvableExit(reason, ancestor, home) {
  if (reason === "label-overflow") {
    const who = ancestor ? ` ${show(ancestor, home)}` : "";
    return `reduce the labels of ancestor${who} to 100 or fewer and retry, or drop that issue and retry (until its labels are 100 or fewer, that issue cannot be used for the scope check)`;
  }
  return "drop that issue and retry";
}

// overlapBothText(r, home) -> the sentence of a findOverlapBoth overlap: #<add> overlaps #<held> (PM <name>), one exit.
// The /pm-remove argument keeps the full form: it is pasted into another session, whose home may differ.
function overlapBothText(r, home) {
  const a = show(r.ref, home);
  const o = show(r.other, home);
  const oFull = label(r.other);
  if (r.relation === "among") return `${a} overlaps ${o} (both passed in this command). Drop the issue under the other (${a}) and retry`;
  const h = r.holder;
  const head = `${a} overlaps ${o} (PM ${h.name})`;
  if (!h.own) return `${head}. Run \`/pm-remove ${oFull}\` in PM ${h.name} (session ${h.session_id || "unknown"}) first, then retry`;
  if (r.relation === "down") return `${head}. Run \`/pm-remove ${oFull}\` first, then add ${a} again`;
  return `${head}: this PM already covers it. Drop ${a} and retry`;
}

// refusalText(r, home?) -> the user-facing sentence for a findOverlapBoth failure.
function refusalText(r, home) {
  if (r.kind === "overlap") return overlapBothText(r, home);
  if (r.kind === "unresolvable") {
    return `cannot verify the scope of ${show(r.ref, home)} (${r.reason}); retrying will not fix it. ${nextActionOf(r.reason)} Or ${unresolvableExit(r.reason, r.ancestor, home)}`;
  }
  return `could not verify the overlap on the forge (${r.reason}). ${nextActionOf(r.reason)} While the forge is unavailable, start with \`/pm-init\` without issues`;
}

module.exports = { findOverlapBoth, refusalText, unresolvableExit };
