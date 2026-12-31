"use strict";
// approval.js — the user's accept of block rows through the generic unrunnable exit (#3093 S9 / S10).
// run-tests-accept-handler.js asks blockAcceptRejection while a failure is open and records blockRowsOf; the
// commit gate and the merge notice ask bindingProblem, which re-computes scope and digest at the current merge base.

const path = require("path");
const { spawnSync } = require("child_process");
const disposition = require(path.join(__dirname, "disposition"));
const pre = require(path.join(__dirname, "preconditions"));
const { unsettledRows } = require(path.join(__dirname, "accept-carry"));
const ROOT = path.join(__dirname, "..", "..", "..", "..");
const { ACCEPT_BASES, readAccepts, validAccepts } = require(path.join(ROOT, "hooks", "workflow-run-tests", "accept-record"));
const { scopeRows } = require(path.join(ROOT, "bin", "workflow", "lib", "test-diff-scope"));
const { BASELINE_BLOCK_ACCEPT_BASIS } = require(path.join(ROOT, "hooks", "lib", "run-tests-completion-note"));
const { normalizeCwd } = require(path.join(ROOT, "hooks", "lib", "path-normalize"));
const RESOLVE = path.join(ROOT, "bin", "resolve-merge-base.sh").replace(/\\/g, "/");

const RERUN_BASELINE = "re-run bin/run-tests-baseline in the session's worktree";

function classificationOf(entry) {
  const c = entry && entry.baseline_classification;
  return c && typeof c === "object" && Array.isArray(c.entries) ? c : null;
}

const pathsOf = (rows) => rows.map((e) => e.path).join(", ");

// blockAcceptRejection({ sessionId, entry }) — why the block accept is refused, or null.
function blockAcceptRejection({ sessionId, entry }) {
  const why = pre.failingPrecondition(entry) || pre.dispatchPrecondition(sessionId, entry) || pre.unrunnablePrecondition(entry);
  if (why !== null) return why;
  const c = classificationOf(entry);
  if (c === null) return "no baseline classification is recorded; run bin/run-tests-baseline first";
  const cover = pre.coverStatus(entry.failing_tests, c.entries);
  if (!cover.covered) {
    return `classification does not cover failing_tests (missing=${cover.missing.length}, foreign=${cover.foreign.length}); ${RERUN_BASELINE}`;
  }
  const other = c.entries.filter((e) => disposition.dispositionOf(e) === "pending" && !disposition.isBlockRow(e));
  if (other.length > 0) return `${other.length} failing test(s) are not block rows (${pathsOf(other)}); fix them or prove them pre-existing`;
  if (!unsettledRows(entry, c.entries).some(disposition.isBlockRow)) return "no block row is awaiting an accept";
  return null;
}

// blockRowsOf(entry) — the identifiers of the block rows the accept records.
function blockRowsOf(entry) {
  const c = classificationOf(entry);
  return (c ? c.entries : []).filter(disposition.isBlockRow)
    .map((e) => ({ path: e.path, class: e.class, detail: e.detail, scope: e.scope, digest: e.scope_digest }));
}

// diffBoundAutoRows(entry) — the run's auto rows whose diff scope made them auto, as {path, scope, digest}.
function diffBoundAutoRows(entry) {
  const c = classificationOf(entry);
  return (c ? c.entries : []).filter((e) => disposition.dispositionOf(e) === "auto" && disposition.isDiffBound(e))
    .map((e) => ({ path: e.path, scope: e.scope, digest: e.scope_digest }));
}

const isRow = (r) => r && typeof r === "object" && ["path", "scope", "digest"].every((k) => typeof r[k] === "string");

// boundAccepts(entry) — boundRows of a run_tests that carries failure_accepts (#3115): the block accepts and the
// auto ones the diff scope made auto. A basis no valid accept stands for reads as a lost record.
function boundAccepts(entry, accepts) {
  const basis = entry.completion_basis;
  const valid = validAccepts(accepts.list);
  const block = valid.filter((a) => a.kind === "block");
  const lost = !accepts.readable || (basis === BASELINE_BLOCK_ACCEPT_BASIS && block.length === 0)
    || (ACCEPT_BASES.includes(basis) && valid.length === 0);
  const rows = block.concat(valid.filter((a) => a.kind === "auto" && disposition.isDiffBound(a)));
  return lost || !rows.every(isRow) ? null : rows;
}

// boundRows(entry) — the rows whose scope and digest a completion depends on, or null when the accept record
// is missing or unreadable. The per-run annotations are read only without a failure_accepts key.
function boundRows(entry) {
  const accepts = readAccepts(entry);
  if (accepts.present) return boundAccepts(entry, accepts);
  const auto = diffBoundAutoRows(entry);
  if (entry.completion_basis !== BASELINE_BLOCK_ACCEPT_BASIS) return auto;
  const acc = entry.baseline_block_accept;
  return Array.isArray(acc) && acc.length > 0 && acc.every(isRow) ? acc.concat(auto) : null;
}

function mergeBaseOf(repoDir, sessionId) {
  const args = [RESOLVE, "-C", repoDir.replace(/\\/g, "/"), "--format", "kv", "--no-fetch"]
    .concat(sessionId ? ["--session", sessionId] : []);
  const r = spawnSync("bash", args, { encoding: "utf8", timeout: 30000, windowsHide: true });
  if (r.status !== 0) return null;
  const kv = Object.fromEntries(String(r.stdout).split(/\r?\n/).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  if (!["RECORDED", "RESOLVED"].includes(kv.state) || !kv.base) return null;
  const v = spawnSync("git", ["-C", repoDir, "rev-parse", "--verify", "--quiet", `${kv.base}^{commit}`],
    { encoding: "utf8", timeout: 5000, windowsHide: true });
  return v.status === 0 ? String(v.stdout).trim() : null;
}

// bindingProblem(entry, { repoDir, sessionId }) — why the completion's scope / digest binding does not hold at the
// current merge base as { why, paths }, or null when it holds (or the completion has none). paths: the tests
// whose binding is stale, [] when the record or the merge base cannot be read.
function bindingProblem(entry, { repoDir, sessionId }) {
  const rows = boundRows(entry);
  if (rows === null) {
    const key = readAccepts(entry).present ? "failure_accepts" : "baseline_block_accept";
    return { why: `the accept record (${key}) is missing or unreadable`, paths: [], unreadable: true };
  }
  if (rows.length === 0) return null;
  const dir = normalizeCwd(repoDir) || repoDir;
  const base = dir ? mergeBaseOf(dir, sessionId) : null;
  if (base === null) return { why: `the merge base of ${repoDir} cannot be resolved`, paths: [], unreadable: false };
  const now = scopeRows(dir, base, rows.map((r) => r.path));
  const stale = rows.filter((r, i) => r.digest === "error" || now[i].digest === "error"
    || now[i].scope !== r.scope || now[i].digest !== r.digest);
  if (stale.length === 0) return null;
  return {
    why: `the diff scope or digest of ${stale.length} failing test(s) changed since run_tests completed (${pathsOf(stale)})`,
    paths: stale.map((r) => r.path), unreadable: false,
  };
}

// staleBinding(entry, ctx) — the `why` of bindingProblem, or null.
function staleBinding(entry, ctx) {
  const problem = bindingProblem(entry, ctx);
  return problem === null ? null : problem.why;
}

module.exports = { blockAcceptRejection, blockRowsOf, diffBoundAutoRows, bindingProblem, staleBinding };
