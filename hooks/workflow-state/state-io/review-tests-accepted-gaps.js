"use strict";
// The session's accepted review-tests gate gaps (#3313) and the gate's last HIGH snapshot.
// Ledger <control dir>/review-tests-accepted-gaps.jsonl: one {v:2, kind, key, path, oid, row, reason} per line.
// Snapshot <control dir>/review-tests-gate-high.json: {v:1, root, at, rows:[{kind,key,path,scope,oid,row}]}.
// A record demotes a gate HIGH only while the content OID (working tree and index) of its path is unchanged.
// Policy and inventory: docs/architecture/claude-code/state-dirs.md.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { controlPath } = require("./control-dir");
const { toWindowsPath } = require("../../lib/branch-diff");

const LEDGER = "review-tests-accepted-gaps.jsonl";
const SNAPSHOT = "review-tests-gate-high.json";
const SCOPES = ["file", "file+stem"];
const sha1 = (data) => crypto.createHash("sha1").update(data).digest("hex");

function safeRel(dir, rel) {
  if (typeof rel !== "string" || rel === "" || rel.includes("\\") || /^[A-Za-z]:/.test(rel)) return false;
  if (path.isAbsolute(rel) || path.posix.isAbsolute(rel) || rel.split("/").includes("..")) return false;
  const abs = path.resolve(dir, rel);
  return abs.startsWith(path.resolve(dir) + path.sep);
}

const stemOf = (rel) => rel.replace(/\.[^./]+$/, "");

// blobOf(abs) -> the git blob OID of the working tree bytes, "-" when absent, null when unreadable.
function blobOf(abs) {
  let bytes;
  try { bytes = fs.readFileSync(abs); } catch (e) { return e.code === "ENOENT" ? "-" : null; }
  return sha1(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes]));
}

function listFiles(dir, rel, out) {
  let entries;
  try { entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch (e) {
    if (e.code === "ENOENT" || e.code === "ENOTDIR") return;
    throw e;
  }
  for (const e of entries) {
    const child = rel + "/" + e.name;
    if (e.isDirectory()) listFiles(dir, child, out);
    else out.add(child);
  }
}

// indexOf(dir, pathspecs) -> {stage0: Map<rel, oid>, conflicted: Set<rel>} | null when git fails.
function indexOf(dir, pathspecs) {
  const r = spawnSync("git", ["--literal-pathspecs", "-C", dir, "ls-files", "-s", "-z", "--", ...pathspecs],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.error || r.status !== 0) return null;
  const stage0 = new Map();
  const conflicted = new Set();
  for (const rec of String(r.stdout || "").split("\0")) {
    const m = /^\d+ ([0-9a-f]+) (\d)\t(.+)$/s.exec(rec);
    if (!m) continue;
    if (m[2] === "0") stage0.set(m[3], m[1]);
    else conflicted.add(m[3]);
  }
  return { stage0, conflicted };
}

function oidOf(dir, spec, idx) {
  const rels = new Set([spec.path]);
  if (spec.scope === "file+stem") {
    const stem = stemOf(spec.path);
    if (stem !== spec.path) {
      try { listFiles(dir, stem, rels); } catch { return null; }
      for (const p of idx.stage0.keys()) if (p.startsWith(stem + "/")) rels.add(p);
      for (const p of idx.conflicted) if (p.startsWith(stem + "/")) return null;
    }
  }
  const parts = [];
  for (const rel of [...rels].sort()) {
    if (idx.conflicted.has(rel)) return null;
    const w = blobOf(path.join(dir, rel));
    if (w === null || (rel === spec.path && w === "-")) return null;
    parts.push(`${w} ${idx.stage0.get(rel) || "-"} ${rel}\n`);
  }
  return sha1(parts.join(""));
}

// contentOids(root, specs [{path, scope}]) -> (oid|null)[] in specs order (one path may carry both scopes);
// one git spawn per call.
function contentOids(root, specs) {
  const dir = toWindowsPath(String(root || ""));
  const valid = specs.map((s) => Boolean(dir && SCOPES.includes(s.scope) && safeRel(dir, s.path)));
  const none = specs.map(() => null);
  if (!valid.includes(true)) return none;
  const pathspecs = new Set();
  for (const s of specs.filter((_, i) => valid[i])) {
    pathspecs.add(s.path);
    if (s.scope === "file+stem" && stemOf(s.path) !== s.path) pathspecs.add(stemOf(s.path) + "/");
  }
  const idx = indexOf(dir, [...pathspecs]);
  if (!idx) return none;
  return specs.map((s, i) => (valid[i] ? oidOf(dir, s, idx) : null));
}

function readText(sid, name) {
  try { return fs.readFileSync(controlPath(sid, name), "utf8"); } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

// readLedger(sid) -> Map<key, Set<oid>>; legacy rows (no v:2 or oid) and torn lines demote nothing.
function readLedger(sid) {
  const ledger = new Map();
  const text = sid ? readText(sid, LEDGER) : null;
  for (const line of (text || "").split("\n")) {
    if (!line.trim()) continue;
    let g;
    try { g = JSON.parse(line); } catch { continue; }
    if (!g || g.v !== 2 || typeof g.key !== "string" || !g.key || typeof g.oid !== "string" || !g.oid) continue;
    if (!ledger.has(g.key)) ledger.set(g.key, new Set());
    ledger.get(g.key).add(g.oid);
  }
  return ledger;
}

// appendLedger(sid, recs) -> the number of records appended; a key and OID already recorded is skipped.
function appendLedger(sid, recs) {
  const ledger = readLedger(sid);
  let n = 0;
  for (const r of recs) {
    if (ledger.has(r.key) && ledger.get(r.key).has(r.oid)) continue;
    const line = JSON.stringify({ v: 2, kind: r.kind, key: r.key, path: r.path, oid: r.oid, row: r.row, reason: r.reason });
    fs.appendFileSync(controlPath(sid, LEDGER, { forWrite: true }), line + "\n");
    if (!ledger.has(r.key)) ledger.set(r.key, new Set());
    ledger.get(r.key).add(r.oid);
    n++;
  }
  return n;
}

function writeSnapshot(sid, snap) {
  const dst = controlPath(sid, SNAPSHOT, { forWrite: true });
  const tmp = `${dst}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(snap) + "\n");
  fs.renameSync(tmp, dst);
}

// readSnapshot(sid) -> the snapshot, or null when absent or malformed.
function readSnapshot(sid) {
  const text = sid ? readText(sid, SNAPSHOT) : null;
  if (text === null) return null;
  try {
    const s = JSON.parse(text);
    return s && s.v === 1 && typeof s.root === "string" && Array.isArray(s.rows) ? s : null;
  } catch { return null; }
}

function removeSnapshot(sid) {
  fs.rmSync(controlPath(sid, SNAPSHOT), { force: true });
}

// carrySnapshot(sid, reason) -> {carried, skipped}, or null with no snapshot; a row whose OID changed is skipped.
function carrySnapshot(sid, reason) {
  const snap = readSnapshot(sid);
  if (!snap) return null;
  const rows = snap.rows.filter((r) => r && typeof r.key === "string" && r.key && typeof r.oid === "string" && r.oid);
  const now = contentOids(snap.root, rows.map((r) => ({ path: r.path, scope: r.scope })));
  const keep = rows.filter((r, i) => now[i] === r.oid);
  appendLedger(sid, keep.map((r) => Object.assign({}, r, { reason })));
  return { carried: keep.length, skipped: snap.rows.length - keep.length };
}

module.exports = { LEDGER, SNAPSHOT, contentOids, readLedger, appendLedger, writeSnapshot, readSnapshot, removeSnapshot, carrySnapshot };
