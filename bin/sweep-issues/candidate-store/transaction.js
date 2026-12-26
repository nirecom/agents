"use strict";
// One write to the candidate store (#2708): re-reads under the lock, and saves only an accepted change.
// state.json goes first. A writer killed in between then leaves a new revision on an old candidate,
// which makes every earlier reader ask again; the other order would leave a change nobody notices.

const fs = require("node:fs");
const path = require("node:path");
const { withLock } = require("../../../hooks/lib/jsonl-rotating-log");
const { renameWithRetry } = require("../../../hooks/workflow-state/state-io/rename-retry");
const { writeJsonAtomic } = require("../../lib/state-root-file");
const files = require("./files");

const LOCK_WAIT_MS = 10000;

const done = (action, revision, extra) => ({ ok: true, action, revision, reason: "", ...extra });
const refuse = (reason, extra) => ({ ok: false, action: "refused", revision: null, reason, ...extra });

const newRow = () => ({ revision: null, last_deep: null, previous_deep_at: null, missed: { count: 0, reason: "" } });

function openTx({ paths, repo, session, io }) {
  const state = files.readState(paths) || files.emptyState({ repo, io });
  const before = JSON.stringify(state);
  const changed = new Map();
  const touched = new Set();
  const tx = {
    state, session, paths,
    nowMs: io.now(),
    now: new Date(io.now()).toISOString(),
    newId: io.newId,
    candidate: (n) => (changed.has(n) ? changed.get(n) : files.readCandidate(paths, n)),
    candidateNumbers: () => files.candidateNumbers(paths),
    revision: (n) => state.issues[n]?.revision ?? null,
    row: (n) => (state.issues[n] ||= newRow()),
    touch(n) {
      const row = tx.row(n);
      if (!touched.has(n)) row.revision = io.newId();
      touched.add(n);
      return row.revision;
    },
    put(n, candidate) {
      changed.set(n, candidate);
      return tx.touch(n);
    },
    drop: (n) => tx.put(n, null),
    commit() {
      if (JSON.stringify(state) !== before) writeJsonAtomic(paths.state, state);
      for (const [n, candidate] of changed) {
        if (candidate) writeJsonAtomic(paths.candidate(n), candidate);
        else files.removeCandidate(paths, n);
      }
      files.removeClosedMoves(paths, state.surveys);
    },
  };
  return tx;
}

function locked({ paths }, fn) {
  try {
    fs.mkdirSync(paths.dir, { recursive: true });
    return withLock(paths.lock, { maxWaitMs: LOCK_WAIT_MS }, fn);
  } catch (e) {
    if (e.code === "ELOCKWAIT") return refuse("lock-timeout");
    if (e instanceof files.BrokenFileError) return refuse("broken", { file: e.file });
    throw e;
  }
}

function transact(ctx, change) {
  return locked(ctx, () => {
    const tx = openTx(ctx);
    const out = change(tx);
    if (out.ok) tx.commit();
    return out;
  });
}

// Keeps each broken file under another name. A lost state.json also loses the open surveys and the
// screens, so what they send later is refused; a lost candidate only moves its issue's revision.
function repair(ctx) {
  const { paths, io } = ctx;
  return locked(ctx, () => {
    const broken = files.findBroken(paths);
    const setAside = (file) => {
      const kept = `${file}.broken-${io.now()}`;
      renameWithRetry(file, kept);
      return path.relative(paths.dir, kept).replace(/\\/g, "/");
    };
    const kept = [];
    if (broken.includes(paths.state)) {
      kept.push(setAside(paths.state));
      writeJsonAtomic(paths.state, files.emptyState(ctx));
    }
    const lost = broken.filter((file) => file !== paths.state);
    if (broken.length > 0) {
      const tx = openTx(ctx);
      for (const file of lost) tx.touch(Number(path.basename(file, ".json")));
      tx.commit();
    }
    kept.push(...lost.map(setAside));
    return done(kept.length > 0 ? "replaced" : "kept", null, { files: kept });
  });
}

module.exports = { done, refuse, transact, repair };
