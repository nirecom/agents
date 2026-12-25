"use strict";
// Paths and raw files of the candidate store (#2708). An unreadable file is never taken for an absent
// one: that would drop approvals and verification dates without a word.

const fs = require("node:fs");
const path = require("node:path");
const { renameWithRetry } = require("../../../hooks/workflow-state/state-io/rename-retry");
const { getStateRoot } = require("../../../hooks/workflow-state/state-io/state-root");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");

const SCHEMA_VERSION = 1;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const CANDIDATE_RE = /^(\d+)\.json$/;

class BrokenFileError extends Error {
  constructor(file) {
    super(`broken store file: ${file}`);
    this.file = file;
  }
}

function storePaths({ storeDir, repo }) {
  if (typeof repo !== "string" || !REPO_RE.test(repo)) throw new Error(`candidate-store: repo must be owner/name: ${repo}`);
  const base = storeDir ? toWindowsPath(storeDir) : path.join(getStateRoot(), "sweep-issues");
  const dir = path.join(base, repo.toLowerCase().replace("/", "__"));
  const candidates = path.join(dir, "candidates");
  const surveys = path.join(dir, "surveys");
  return {
    dir, candidates, surveys,
    state: path.join(dir, "state.json"),
    lock: path.join(dir, "store.lock"),
    candidate: (n) => path.join(candidates, `${n}.json`),
    moves: (surveyId) => path.join(surveys, `${surveyId}.moves.tsv`),
  };
}

function issueNumber(value) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`candidate-store: not an issue number: ${value}`);
  return n;
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isRecord = (value) => isObject(value) && value.schema_version === SCHEMA_VERSION;
const isState = (value) => isRecord(value) && [value.issues, value.surveys, value.presentations].every(isObject);

function readRecord(file, isValid) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new BrokenFileError(file);
  }
  if (!isValid(value)) throw new BrokenFileError(file);
  return value;
}

const readState = (paths) => readRecord(paths.state, isState);
const readCandidate = (paths, n) => readRecord(paths.candidate(n), isRecord);

const emptyState = ({ repo, io }) => ({
  schema_version: SCHEMA_VERSION, repo, created_at: new Date(io.now()).toISOString(),
  issues: {}, round: null, surveys: {}, presentations: {},
});

function namesIn(dir) {
  try {
    return fs.readdirSync(dir);
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
}

const candidateNumbers = (paths) => namesIn(paths.candidates)
  .map((name) => CANDIDATE_RE.exec(name)).filter(Boolean).map((m) => Number(m[1])).sort((a, b) => a - b);

function findBroken(paths) {
  const checks = [() => readState(paths), ...candidateNumbers(paths).map((n) => () => readCandidate(paths, n))];
  return checks.flatMap((check) => {
    try {
      check();
      return [];
    } catch (e) {
      if (e instanceof BrokenFileError) return [e.file];
      throw e;
    }
  });
}

const leftovers = (paths) => [paths.dir, paths.candidates]
  .flatMap((dir) => namesIn(dir).filter((name) => name.endsWith(".tmp")).map((name) => path.join(dir, name)));

// Call under the lock only: outside it, a temp file may belong to a writer that is still running.
function removeLeftovers(paths) {
  for (const file of leftovers(paths)) fs.rmSync(file, { force: true });
}

// Moved away first: on Windows, a reader that opens a file being deleted gets EPERM instead of ENOENT.
function removeCandidate(paths, n) {
  const file = paths.candidate(n);
  const gone = `${file}.${process.pid}.tmp`;
  try {
    renameWithRetry(file, gone);
  } catch (e) {
    if (e.code === "ENOENT") return;
    throw e;
  }
  fs.rmSync(gone, { force: true });
}

function writeMoves(paths, surveyId, text) {
  fs.mkdirSync(paths.surveys, { recursive: true });
  fs.writeFileSync(paths.moves(surveyId), text);
  return paths.moves(surveyId);
}

function removeClosedMoves(paths, surveys) {
  const open = new Set(Object.keys(surveys).map((id) => path.basename(paths.moves(id))));
  for (const name of namesIn(paths.surveys)) {
    if (!open.has(name)) fs.rmSync(path.join(paths.surveys, name), { force: true });
  }
}

module.exports = {
  SCHEMA_VERSION, BrokenFileError, storePaths, issueNumber, readState, readCandidate, emptyState, candidateNumbers,
  findBroken, leftovers, removeLeftovers, removeCandidate, writeMoves, removeClosedMoves,
};
