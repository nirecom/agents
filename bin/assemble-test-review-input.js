#!/usr/bin/env node
"use strict";

// bin/assemble-test-review-input.js — /review-tests RT-2 input assembler (#1993 S5).
// Usage: assemble-test-review-input.js --session <sid> --worktree <wt> --output <path>
// Writes the three sections of skills/_shared/test-review-input-contract.md: a full review lists its
// targets, a delta review shows their diffs, both of the index version. Stdout: the SCOPE= / REASON= lines of bin/select-review-scope.js.
// Exit: 0 written (SCOPE=unchanged: nothing written); 2 usage; 11 the reviewed version cannot be read,
// or the sent / over-limit record cannot be written; 20 no review target and no deleted test; 21 over
// the input limit (never truncated; marker and Dropped recorded); 22 an unstaged or untracked test;
// 23 select-review-scope.js failed; 1 an unexpected failure.
// The old output and sent record are removed first, so no stop leaves a stale one behind.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { SESSION_ID_VALID_RE } = require("../hooks/workflow-state/state-io/core");
const { computeWorkingTreeDiff, toWindowsPath } = require("../hooks/lib/branch-diff");
const { isReviewScopePath, dropMergeIncomingPaths } = require("../hooks/workflow-gate/review-tests-evidence");
const { deltaTargets, recordOverLimit, BaselineError } = require("./lib/test-review-input/delta-render");
const { changesSinceReviewed, clearRevertedDropped, clearSentRecord, writeSentRecord } = require("./lib/test-review-input/index-record");
const { splitRefused, fullTargets, render } = require("./lib/test-review-input/path-list");

const NAME = "assemble-test-review-input";
const EXIT = { OK: 0, USAGE: 2, BASELINE_FAILED: 11, EMPTY: 20, OVER_LIMIT: 21, UNSTAGED: 22, SELECT_FAILED: 23 };
// D2: the CLI input limit minus the room kept for the fixed context and the plan bundle.
const CHAR_MARGIN = 262144;
const DEFAULT_MAX_LINES = 20000;

function err(msg) {
  process.stderr.write(`${NAME}: ${msg}\n`);
}

function parseArgs(argv) {
  const out = { session: null, worktree: null, output: null };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, "");
    if (!argv[i].startsWith("--") || !(key in out) || i + 1 >= argv.length) {
      return { error: `unknown or incomplete argument: ${argv[i]}` };
    }
    out[key] = argv[++i];
  }
  // An empty --worktree is RT-2's "resolve it yourself" contract: the repository of the current directory.
  for (const k of ["session", "output"]) if (!out[k]) return { error: `--${k} is required` };
  if (out.worktree === null) return { error: "--worktree is required" };
  if (!SESSION_ID_VALID_RE.test(out.session)) return { error: "--session value malformed" };
  return out;
}

function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${String(r.stderr || "").trim()}`);
  return r.stdout;
}

function zList(text) {
  return String(text || "").split("\0").filter(Boolean).map((p) => p.replace(/\\/g, "/"));
}

// D6: a test that differs between the index and the worktree, or is not in the index at all.
function unstagedTests(wt) {
  const unstaged = zList(git(wt, ["diff", "--name-only", "-z"]));
  const untracked = zList(git(wt, ["ls-files", "--others", "--exclude-standard", "-z"]));
  return Array.from(new Set([...unstaged, ...untracked])).filter(isReviewScopePath).sort();
}

function runSelect(sid, wt) {
  const cli = path.join(__dirname, "select-review-scope.js");
  const r = spawnSync(process.execPath, [cli, "--session", sid, "--worktree", wt], {
    encoding: "utf8", maxBuffer: 64 * 1024 * 1024, windowsHide: true,
  });
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.status !== 0) return { code: r.status === EXIT.BASELINE_FAILED ? r.status : EXIT.SELECT_FAILED, error: `select-review-scope exited ${r.status === null ? r.signal : r.status}` };
  const sel = { scope: "", reason: "", review: [], deleted: [], inventory: [] };
  for (const line of String(r.stdout || "").split(/\r?\n/)) {
    if (line.startsWith("SCOPE=")) sel.scope = line.slice(6);
    else if (line.startsWith("REASON=")) sel.reason = line.slice(7);
    else {
      const tab = line.indexOf("\t");
      const key = tab < 0 ? "" : line.slice(0, tab).toLowerCase();
      if (key in sel && Array.isArray(sel[key])) sel[key].push(line.slice(tab + 1));
    }
  }
  if (!["full", "delta", "unchanged"].includes(sel.scope)) return { error: "select-review-scope printed no SCOPE" };
  return sel;
}

// D3 (full scope): tests gone from the index that the merge base...HEAD or HEAD...index/worktree
// records name (deletions and rename sources), merge-incoming ones dropped.
function fullScopeDeleted(wt) {
  const diff = computeWorkingTreeDiff(wt);
  if (!diff) {
    err("no merge base resolves; Deleted lists the staged deletions only");
    return zList(git(wt, ["diff", "--cached", "--name-only", "--diff-filter=D", "-z"])).filter(isReviewScopePath);
  }
  const index = new Set(zList(git(wt, ["ls-files", "-z"])));
  const gone = new Set();
  for (const rec of diff.rawRecords) {
    for (const p of rec.paths) if (isReviewScopePath(p) && !index.has(p)) gone.add(p);
  }
  return dropMergeIncomingPaths(wt, Array.from(gone)).paths;
}

// Full scope: tests added or changed in a commit before the first review are still in the index,
// but the manifest (git diff --cached) never lists them; take them from the same merge base records.
function fullScopeCommitted(wt) {
  const diff = computeWorkingTreeDiff(wt);
  if (!diff) return [];
  const index = new Set(zList(git(wt, ["ls-files", "-z"])));
  const kept = new Set();
  for (const rec of diff.rawRecords) {
    for (const p of rec.paths) if (isReviewScopePath(p) && index.has(p)) kept.add(p);
  }
  return dropMergeIncomingPaths(wt, Array.from(kept)).paths;
}

function relOf(wt, abs) {
  const root = `${String(wt).replace(/\\/g, "/").replace(/\/+$/, "")}/`;
  const p = String(abs).replace(/\\/g, "/");
  return p.startsWith(root) ? p.slice(root.length) : p;
}

// Line limit: env -> bin/get-config-var -> default (review-plan-codex resolve_threshold order).
function maxLines() {
  const ok = (v) => /^[0-9]{1,18}$/.test(String(v || "")) && !/^0+$/.test(String(v));
  const env = process.env.CODEX_REVIEW_MAX_PLAN_LINES;
  if (ok(env)) return Number(env);
  const r = spawnSync("bash", [path.join(__dirname, "get-config-var"), "CODEX_REVIEW_MAX_PLAN_LINES", String(DEFAULT_MAX_LINES)], {
    encoding: "utf8", windowsHide: true,
  });
  const v = r.status === 0 ? String(r.stdout || "").trim() : "";
  return ok(v) ? Number(v) : DEFAULT_MAX_LINES;
}

// Code-point limit read from the guard's assignment line; null (fail-closed) when unreadable.
function maxCodePoints() {
  try {
    const src = fs.readFileSync(path.join(__dirname, "lib", "cli-exec-guard.sh"), "utf8");
    const m = src.match(/^CODEX_INPUT_CHAR_LIMIT=(\d+)\s*$/m);
    const n = m ? Number(m[1]) - CHAR_MARGIN : NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function codePoints(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) i++;
    }
    n++;
  }
  return n;
}

function checkLimits(text) {
  const charLimit = maxCodePoints();
  if (charLimit === null) {
    err("CODEX_INPUT_CHAR_LIMIT is unreadable from bin/lib/cli-exec-guard.sh; refusing to write (fail-closed)");
    return false;
  }
  const lineLimit = maxLines();
  const lines = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  const chars = codePoints(text);
  if (lines <= lineLimit && chars <= charLimit) return true;
  err(`input over the limit: ${lines} lines (limit ${lineLimit}), ${chars} code points (limit ${charLimit}); not truncated — narrow the staged tests`);
  return false;
}

function writeAtomic(out, text) {
  const tmp = `${out}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, out);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

function main(argv) {
  const args = parseArgs(argv);
  if (args.error) {
    err(args.error);
    return EXIT.USAGE;
  }
  const out = toWindowsPath(args.output);
  let wt = args.worktree ? toWindowsPath(args.worktree) : "";
  if (!wt) wt = git(process.cwd(), ["rev-parse", "--show-toplevel"]).trim();
  fs.rmSync(out, { force: true });
  try {
    clearSentRecord(args.session);
  } catch (e) {
    err(`the old sent record cannot be removed: ${e.message}`);
    return EXIT.BASELINE_FAILED;
  }

  const dirty = unstagedTests(wt);
  if (dirty.length > 0) {
    for (const p of dirty) err(`unstaged or untracked test: ${p}`);
    err("stage these tests (git add) so the index and the worktree agree, then rerun");
    return EXIT.UNSTAGED;
  }

  try {
    clearRevertedDropped(args.session, wt);
  } catch (e) {
    err(e.message);
    return EXIT.BASELINE_FAILED;
  }
  const sel = runSelect(args.session, wt);
  if (sel.error) {
    err(sel.error);
    return sel.code || EXIT.SELECT_FAILED;
  }
  process.stdout.write(`SCOPE=${sel.scope}\nREASON=${sel.reason}\n`);
  if (sel.scope === "unchanged") return EXIT.OK;

  const rels = new Set(sel.review.map((abs) => relOf(wt, abs)));
  if (sel.scope === "full") for (const p of fullScopeCommitted(wt)) rels.add(p);
  const deletedSet = new Set(sel.deleted);
  let sorted;
  let split;
  let targets;
  let incoming;
  try {
    // A change since the reviewed version is a target even when the manifest selection misses it.
    const since = changesSinceReviewed(args.session, wt);
    incoming = since.incoming;
    const index = new Set(zList(git(wt, ["ls-files", "-z"])));
    for (const p of since.changed) (index.has(p) ? rels : deletedSet).add(p);
    sorted = Array.from(rels).sort();
    split = splitRefused(wt, sorted);
    targets = sel.scope === "delta" ? deltaTargets(wt, args.session, split.readable) : fullTargets(wt, split.readable);
  } catch (e) {
    if (!(e instanceof BaselineError) || e.kind !== "read") throw e;
    err(e.message);
    return EXIT.BASELINE_FAILED;
  }
  if (sel.scope === "full") for (const p of fullScopeDeleted(wt)) deletedSet.add(p);
  const deleted = Array.from(deletedSet).sort();
  if (sorted.length === 0 && deleted.length === 0) {
    err("no review target and no deleted test; nothing to review");
    return EXIT.EMPTY;
  }

  const text = render({ targets, refused: split.refused, deleted, inventory: sel.inventory });
  if (!checkLimits(text)) {
    const failed = recordOverLimit(args.session, wt, sel.scope, [...sorted, ...deleted]);
    for (const m of failed) err(m);
    return failed.length ? EXIT.BASELINE_FAILED : EXIT.OVER_LIMIT;
  }
  try {
    writeSentRecord(args.session, wt, [...sorted, ...deleted, ...incoming], {
      mustRead: sel.scope === "full" ? split.readable : [],
      dropped: split.refused,
    });
  } catch (e) {
    err(`sent record not written: ${e.message}`);
    return EXIT.BASELINE_FAILED;
  }
  writeAtomic(out, text);
  return EXIT.OK;
}

if (require.main === module) {
  let code = 1; // an unexpected failure (a git read): nothing written, the old output already gone
  try {
    code = main(process.argv.slice(2));
  } catch (e) {
    err(String((e && e.message) || e).split("\n")[0]);
  }
  process.exit(code);
}

module.exports = { main };
