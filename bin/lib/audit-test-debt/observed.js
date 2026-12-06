"use strict";
// bin/lib/audit-test-debt/observed.js — observed.tsv, the test debt audit's record of the last published
// observation of each test path on this test compute node (#2488): rows path<TAB>sha<TAB>epoch. It is
// written only after a successful publish, so a path a failed run observed runs again first next time.
const fs = require("node:fs");

const SHA_RE = /^[0-9a-f]{7,64}$/;

// readObserved(file) -> Map(path -> {sha, epoch}); no file or a malformed row reads as not observed.
function readObserved(file) {
  const m = new Map();
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch { return m; }
  for (const line of text.split(/\r?\n/)) {
    const [p, sha, epoch] = line.split("\t");
    if (p && SHA_RE.test(sha || "") && /^\d+$/.test(epoch || "")) m.set(p, { sha, epoch: Number(epoch) });
  }
  return m;
}

// writeObserved(file, paths, sha, epoch) — paths recorded at sha/epoch; other paths' rows stay. Written
// through a temp file and a rename, so a reader never sees half a file.
function writeObserved(file, paths, sha, epoch) {
  const m = readObserved(file);
  for (const p of paths) m.set(p, { sha, epoch });
  const rows = [...m].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([p, v]) => `${p}\t${v.sha}\t${v.epoch}`);
  const tmp = `${file}.new.${process.pid}`;
  fs.writeFileSync(tmp, rows.length ? rows.join("\n") + "\n" : "");
  fs.renameSync(tmp, file);
}

// auditComplete({planPaths, observed, runObserved, head}) — true when every plan path was published at
// head (observed.tsv) or observed in this run.
function auditComplete({ planPaths, observed, runObserved, head }) {
  const run = new Set(runObserved);
  return planPaths.every((p) => run.has(p) || (observed.has(p) && observed.get(p).sha === head));
}

module.exports = { readObserved, writeObserved, auditComplete };
