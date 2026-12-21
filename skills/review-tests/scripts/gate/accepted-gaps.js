"use strict";
// The session's accepted review-tests gaps (#3267, #3313). A gate HIGH row is keyed by kind, path and
// (case-markers) code= without its volatile fields, and bound to the content OID of that path; it is
// demoted only when the session ledger holds both. The store lives under hooks/.

const { flat } = require("./format");

const STORE = "../../../../hooks/workflow-state/state-io/review-tests-accepted-gaps";

// storeModule() -> the store module, or null in a tree that ships the gate without hooks/.
function storeModule() {
  try { return require(STORE); } catch (e) {
    if (e.code === "MODULE_NOT_FOUND" && String(e.message).includes("review-tests-accepted-gaps")) return null;
    throw e;
  }
}

const firstColumn = (text) => text.split(" | ")[0];
const PARSERS = {
  "heavy-hard": (t) => [(/^HEAVY: (.+?) tier=/.exec(t) || [])[1], "", "file+stem"],
  "missed-append-target": (t) => [firstColumn(t), "", "file"],
  "unvalidated-dup-group-keep": (t) => [firstColumn(t), "", "file"],
  "case-markers": (t) => [(/^HIGH: (.+?)(?: \(| line \d+:)/.exec(t) || [])[1], (/\bcode=(\S+)/.exec(t) || [])[1], "file"],
  "coverage-uncovered-language": (t) => [firstColumn(t), "", "file"],
  "coverage-unsupported": (t) => [firstColumn(t), "", "file"],
};

// parseGap(kind, row) -> {key, path, scope} | null when the row matches no known shape.
function parseGap(kind, row) {
  const parse = Object.prototype.hasOwnProperty.call(PARSERS, kind) ? PARSERS[kind] : null;
  if (!parse || typeof row !== "string") return null;
  const [p, sub, scope] = parse(flat(row).trim());
  if (!p || /\s\|\s|\t/.test(p) || sub === undefined) return null;
  return { key: [kind, p, sub].join("\t"), path: p, scope };
}

const keyFor = (kind, row) => (parseGap(kind, row) || { key: null }).key;

// withOids(entries, root, store) ->[{e, gap, oid}] for each entry with a key; oid null when unverifiable.
function withOids(entries, root, store) {
  const parsed = entries.map((e) => ({ e, gap: parseGap(e.kind, e.row) })).filter((x) => x.gap);
  if (parsed.length === 0 || !store) return parsed.map((x) => Object.assign(x, { oid: null }));
  const oids = store.contentOids(root, parsed.map((x) => ({ path: x.gap.path, scope: x.gap.scope })));
  return parsed.map((x, i) => Object.assign(x, { oid: oids[i] }));
}

// readLedger(sid) -> Map<key, Set<oid>>; empty with no session or no store, so nothing is demoted.
function readLedger(sid) {
  const store = sid ? storeModule() : null;
  return store ? store.readLedger(sid) : new Map();
}

// demoteAccepted(lists, ledger, root) -> {kept, accepted}; a row is demoted only when key and OID both match.
function demoteAccepted(lists, ledger, root) {
  const all = lists.flat().filter((e) => ledger.has(keyFor(e.kind, e.row)));
  const hit = new Set(withOids(all, root, storeModule())
    .filter((x) => x.oid && ledger.get(x.gap.key).has(x.oid)).map((x) => x.e));
  const accepted = [];
  const kept = lists.map((list) => list.filter((e) => {
    if (!hit.has(e)) return true;
    accepted.push(e);
    return false;
  }));
  return { kept, accepted };
}

// snapshotOf(lists, root) -> the snapshot rows [{kind,key,path,scope,oid,row}]; rows without an OID are left out.
function snapshotOf(lists, root) {
  return withOids(lists.flat(), root, storeModule()).filter((x) => x.oid)
    .map((x) => ({ kind: x.e.kind, key: x.gap.key, path: x.gap.path, scope: x.gap.scope, oid: x.oid, row: x.e.row }));
}

// replaceSnapshot(sid, root, rows) — the CLI gate's whole-file replace; best effort, a failure carries nothing.
function replaceSnapshot(sid, root, rows) {
  const store = sid ? storeModule() : null;
  if (!store) return;
  try {
    store.writeSnapshot(sid, { v: 1, root: String(root || ""), at: new Date().toISOString(), rows });
  } catch {
    try { store.removeSnapshot(sid); } catch { /* nothing left to carry either way */ }
  }
}

// recordAccepted(sid, kind, row, reason, root) -> the ledger record, or null when no key or OID can be derived.
function recordAccepted(sid, kind, row, reason, root) {
  const store = storeModule();
  const [x] = withOids([{ kind, row }], root, store);
  if (!store || !x || !x.oid) return null;
  const rec = { kind, key: x.gap.key, path: x.gap.path, oid: x.oid, row, reason };
  store.appendLedger(sid, [rec]);
  return rec;
}

module.exports = { keyFor, parseGap, readLedger, demoteAccepted, snapshotOf, replaceSnapshot, recordAccepted };
