"use strict";
// bin/lib/audit-test-debt/update.js — the next test debt ledger (#2488): for each kind this audit judged,
// this node's rows of the paths it observed are replaced by its verdicts; every other row stays. Also the
// open PR's branch delta (its change since the merge-base) and its replay onto a newer base ledger.
const { COLUMNS, serialize } = require("../test-debt-ledger");

const KINDS = ["xfail", "heavy", "long"];
const str = (e) => Object.fromEntries(COLUMNS.map((c) => [c, e[c] === undefined || e[c] === null ? "-" : String(e[c])]));
const keyOf = (e) => ["kind", "node", "path", "case"].map((c) => e[c]).join("\t");
const rowOf = (e) => COLUMNS.map((c) => str(e)[c]).join("\t");
const rowsOf = (entries) => entries.map(rowOf).sort().join("\n");
const sorted = (entries) => entries.slice().sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0));

// nextLedger(ledger, judged, node, observed) -> {ledger (sorted by kind,node,path,case), changed}.
// judged: {xfail?, heavy?, long?} verdict entries; observed: {xfail?, heavy?, long?} paths. For a kind in
// judged, this node's rows of that kind whose path is in observed[kind] are replaced by the verdicts on
// those paths; observed[kind] left out means every path of the kind was observed. The older form
// nextLedger(ledger, {node, xfail?, heavy?, long?}) treats every judged kind as wholly observed.
function nextLedger(ledger, judged, node, observed) {
  if (node === undefined && judged && typeof judged.node === "string") node = judged.node;
  const obs = observed || {};
  const kinds = KINDS.filter((k) => Array.isArray(judged[k]));
  const owned = new Map(kinds.map((k) => [k, Array.isArray(obs[k]) ? new Set(obs[k]) : null]));
  const inScope = (k, p) => owned.has(k) && (owned.get(k) === null || owned.get(k).has(p));
  const kept = ledger.filter((e) => !(e.node === node && inScope(e.kind, e.path)));
  const added = kinds.flatMap((k) => judged[k].filter((e) => inScope(k, e.path)).map((e) => str(Object.assign({}, e, { kind: k, node }))));
  const byKey = new Map();
  for (const e of kept.map(str).concat(added)) byKey.set(keyOf(e), e);
  const next = sorted([...byKey.values()]);
  // No verdict changed: the ledger is handed back as it was, so an unchanged audit never rewrites it.
  if (rowsOf(next) === rowsOf(ledger)) return { ledger, changed: false };
  return { ledger: next, changed: true };
}

// branchDelta({mergeBase, tip}) -> {set: Map(key -> entry), removed: Set(key), before: Map(key -> row)}:
// every row the branch added, changed or removed since its merge-base; `before` is the merge-base row.
function branchDelta({ mergeBase, tip }) {
  const mb = new Map(mergeBase.map((e) => [keyOf(e), e]));
  const tp = new Map(tip.map((e) => [keyOf(e), e]));
  const delta = { set: new Map(), removed: new Set(), before: new Map() };
  for (const [k, e] of tp) {
    if (mb.has(k) && rowOf(mb.get(k)) === rowOf(e)) continue;
    delta.set.set(k, e);
    delta.before.set(k, mb.has(k) ? rowOf(mb.get(k)) : null);
  }
  for (const [k, e] of mb) {
    if (tp.has(k)) continue;
    delta.removed.add(k);
    delta.before.set(k, rowOf(e));
  }
  return delta;
}

// applyDelta(base, delta) — base with the delta laid on, key by key. A key the base changed since the
// merge-base (its row differs from the merge-base's, or it added a key the branch also added) keeps the
// base's row: the base wins.
function applyDelta(base, delta) {
  const out = new Map(base.map((e) => [keyOf(e), e]));
  const untouched = (k) => (out.has(k) ? rowOf(out.get(k)) : null) === delta.before.get(k);
  for (const [k, e] of delta.set) if (untouched(k)) out.set(k, e);
  for (const k of delta.removed) if (untouched(k)) out.delete(k);
  return sorted([...out.values()]);
}

// ledgerDiff(before, after) -> ["- row", "+ row"] lines, rows in ledger column order (repo-relative paths only).
function ledgerDiff(before, after) {
  const b = new Set(before.map(str).map((e) => COLUMNS.map((c) => e[c]).join(" ")));
  const a = new Set(after.map(str).map((e) => COLUMNS.map((c) => e[c]).join(" ")));
  return [...b].filter((r) => !a.has(r)).map((r) => `- ${r}`).concat([...a].filter((r) => !b.has(r)).map((r) => `+ ${r}`));
}

module.exports = { nextLedger, branchDelta, applyDelta, ledgerDiff, serialize };
