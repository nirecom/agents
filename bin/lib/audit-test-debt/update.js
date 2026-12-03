"use strict";
// bin/lib/audit-test-debt/update.js — the next test debt ledger (#2488): each kind this audit judged
// replaces this node's entries of that kind; other kinds and other nodes' rows stay as they are.
const { COLUMNS, serialize } = require("../test-debt-ledger");

const KINDS = ["xfail", "heavy", "long"];
const str = (e) => Object.fromEntries(COLUMNS.map((c) => [c, e[c] === undefined || e[c] === null ? "-" : String(e[c])]));
const keyOf = (e) => ["kind", "node", "path", "case"].map((c) => e[c]).join("\t");
const rowsOf = (entries) => entries.map((e) => COLUMNS.map((c) => e[c]).join("\t")).sort().join("\n");

// nextLedger(ledger, {node, xfail?, heavy?, long?}) -> {ledger (sorted by kind,node,path,case), changed}.
function nextLedger(ledger, verdicts) {
  const { node } = verdicts;
  const judged = KINDS.filter((k) => Array.isArray(verdicts[k]));
  const kept = ledger.filter((e) => !(e.node === node && judged.includes(e.kind)));
  const added = judged.flatMap((k) => verdicts[k].map((e) => str(Object.assign({}, e, { kind: k, node }))));
  const byKey = new Map();
  for (const e of kept.map(str).concat(added)) byKey.set(keyOf(e), e);
  const next = [...byKey.values()].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0));
  // No verdict changed: the ledger is handed back as it was, so an unchanged audit never rewrites it.
  if (rowsOf(next) === rowsOf(ledger.map(str))) return { ledger, changed: false };
  return { ledger: next, changed: true };
}

// ledgerDiff(before, after) -> ["- row", "+ row"] lines, rows in ledger column order (repo-relative paths only).
function ledgerDiff(before, after) {
  const b = new Set(before.map(str).map((e) => COLUMNS.map((c) => e[c]).join(" ")));
  const a = new Set(after.map(str).map((e) => COLUMNS.map((c) => e[c]).join(" ")));
  return [...b].filter((r) => !a.has(r)).map((r) => `- ${r}`).concat([...a].filter((r) => !b.has(r)).map((r) => `+ ${r}`));
}

module.exports = { nextLedger, ledgerDiff, serialize };
