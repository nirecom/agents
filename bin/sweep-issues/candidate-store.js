"use strict";
// The sweep-issues candidate store (#2708): <base>/<owner>__<repo>/ holds state.json, one file per
// candidate, and the path states of each open survey. Only pipeline.js writes through it.
// Every write returns { ok, action, revision, reason } and is checked again under the lock.
//   openStore({ storeDir, repo, session, dryRun }, io) -> store, or { ok:false, reason, file?, repair }
// `dryRun` opens it read-only: every write throws, and the temp files of a killed writer stay.

const { withDefaults } = require("./sweep-io");
const files = require("./candidate-store/files");
const { transact, repair } = require("./candidate-store/transaction");
const { ingestOne, beginSurvey, closeSurvey, expire } = require("./candidate-store/surveys");
const { present, decide, claim, recordStep, settle, markStale, resolve } = require("./candidate-store/decisions");

const WRITES = { ingestOne, beginSurvey, closeSurvey, expire, present, decide, claim, recordStep, settle, markStale, resolve };

function openStore({ storeDir, repo, session, dryRun = false }, io) {
  const ctx = { paths: files.storePaths({ storeDir, repo }), repo: repo.toLowerCase(), session, io: withDefaults(io) };
  const { paths } = ctx;
  const writing = (name, write) => (...args) => {
    if (dryRun) throw new Error(`candidate-store: ${name} on a store opened read-only`);
    return write(...args);
  };
  const repairStore = writing("repair", () => repair(ctx));
  const closed = (reason, extra) => ({ ok: false, reason, ...extra, repair: repairStore });

  const [broken] = files.findBroken(paths);
  if (broken) return closed("broken", { file: broken });
  if (!dryRun && files.leftovers(paths).length > 0) {
    const swept = transact(ctx, () => {
      files.removeLeftovers(paths);
      return { ok: true };
    });
    if (!swept.ok) return closed(swept.reason, { file: swept.file });
  }

  const state = () => files.readState(paths) || files.emptyState(ctx);
  const store = {
    ok: true,
    state,
    candidate: (n) => files.readCandidate(paths, files.issueNumber(n)),
    candidates: () => files.candidateNumbers(paths).map((n) => files.readCandidate(paths, n)).filter(Boolean),
    revision: (n) => state().issues[files.issueNumber(n)]?.revision ?? null,
    repair: repairStore,
  };
  for (const [name, write] of Object.entries(WRITES)) {
    store[name] = writing(name, (...args) => transact(ctx, (tx) => write(tx, ...args)));
  }
  return store;
}

module.exports = { openStore };
