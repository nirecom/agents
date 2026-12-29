#!/usr/bin/env node
"use strict";

// bin/select-review-scope.js — /review-tests RT-2 scope selection (#2327).
// Usage: select-review-scope.js --session <sid> --worktree <path-or-empty>
// Stdout, one item per line: SCOPE=<full|delta|unchanged>, REASON=<...> (vocabulary:
// hooks/workflow-gate/review-scope-delta.js), REVIEW\t<abs>,
// DELETED\t<rel>, INVENTORY\t<rel>.
// Exit: 0 ok; 2 usage / malformed session id; 4 input error (manifest failure, or a
// REVIEW path missing from the worktree — the #1455 deterministic pre-check); 11 the Dropped record or
// the reviewed version cannot be read (#2929).
// Side effect: a delta selection clears the unreviewed control marker (clearUnreviewedEvidence).

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { SESSION_ID_VALID_RE } = require("../hooks/workflow-state/state-io/core");
const { readState, clearReviewTestsUnreviewed } = require("../hooks/workflow-state/state-io");
const { resolveSessionWorktreePath } = require("../hooks/workflow-state/resolve-worktree-path");
const { computeReviewScopeManifest, computeVerifySide, isValidRecordedManifest } = require("../hooks/workflow-gate/review-tests-evidence");
const { latestRecordedManifest, decideReviewScope } = require("../hooks/workflow-gate/review-scope-delta");
const { toWindowsPath } = require("../hooks/lib/branch-diff");
const { BaselineError } = require("./lib/review-baseline/store");
const { pendingDroppedOf, recordedChangesOf } = require("./lib/test-review-input/index-record");

const NAME = "select-review-scope";

function parseArgs(argv) {
  const out = { session: null, worktree: "" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if ((a === "--session" || a === "--worktree") && i + 1 < argv.length) {
      out[a.slice(2)] = argv[++i];
    } else {
      return { error: `unknown or incomplete argument: ${a}` };
    }
  }
  if (!out.session) return { error: "--session <sid> is required" };
  if (!SESSION_ID_VALID_RE.test(out.session)) return { error: "--session value malformed" };
  return out;
}

function slash(p) {
  return String(p).replace(/\\/g, "/").replace(/\/+$/, "");
}

function resolveWorktree(sid, explicit) {
  if (explicit) return toWindowsPath(explicit);
  const fromState = resolveSessionWorktreePath(sid);
  if (fromState) return toWindowsPath(fromState);
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf8", timeout: 5000, stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
    }).trim();
  } catch (_) {
    return null;
  }
}

// #2929: the selection writes no unreviewed marker (the over-limit:<scope> marker is the assemble's);
// a delta selection clears an earlier one. Fail-open: a failed clear only leaves the old stuck state.
function clearUnreviewedEvidence(sid, decision) {
  if (decision.scope !== "delta") return;
  try {
    clearReviewTestsUnreviewed(sid);
  } catch (e) {
    process.stderr.write(`${NAME}: unreviewed evidence not updated: ${String((e && e.message) || e).replace(/\s+/g, " ")}\n`);
  }
}

function main(argv) {
  const args = parseArgs(argv);
  if (args.error) {
    process.stderr.write(`${NAME}: ${args.error}\n`);
    return 2;
  }
  const worktree = resolveWorktree(args.session, args.worktree);
  if (!worktree) {
    process.stderr.write(`${NAME}: no worktree resolved (pass --worktree)\n`);
    return 4;
  }
  // #3193 D2/D3: the scope compares against the recorded head (verify side); a recorded head that
  // cannot be read reviews the record side's scope in full (no-record). The unreviewed evidence
  // fingerprint is always the record side's, the basis computeAcceptedManifest recomputes.
  const opts = { sessionId: args.session };
  const state = readState(args.session);
  const recorded = state ? latestRecordedManifest(state.events) : null;
  const verify = computeVerifySide(worktree, recorded, opts, computeReviewScopeManifest);
  const recordSide = !isValidRecordedManifest(recorded) || !verify.ok
    ? verify : computeReviewScopeManifest(worktree, opts);
  const failed = !verify.ok ? verify : (!recordSide.ok ? recordSide : null);
  if (failed) {
    process.stderr.write(`${NAME}: review-scope manifest failed: ${failed.error}\n`);
    return 4;
  }
  const current = verify.headUnreadable ? recordSide : verify;
  let decision;
  if (!state) {
    decision = { ...decideReviewScope(null, current), reason: "no-state" };
  } else if (verify.headUnreadable) {
    decision = decideReviewScope(null, current);
  } else {
    // Without an accepted manifest the recorded version alone finds the change since the last review.
    const p = (isValidRecordedManifest(recorded) ? pendingDroppedOf : recordedChangesOf)(args.session, worktree);
    decision = decideReviewScope(recorded, { ...current, ...p, files: { ...p.files, ...current.files } });
  }

  const root = slash(worktree);
  const abs = (rel) => `${root}/${rel}`;
  const missing = decision.review.filter((rel) => !fs.existsSync(path.join(worktree, rel)));
  if (missing.length > 0) {
    for (const rel of missing) process.stderr.write(`${NAME}: review input missing from worktree: ${abs(rel)}\n`);
    return 4;
  }

  if (state) clearUnreviewedEvidence(args.session, decision);
  const lines = [`SCOPE=${decision.scope}`, `REASON=${decision.reason}`];
  for (const rel of decision.review) lines.push(`REVIEW\t${abs(rel)}`);
  for (const rel of decision.deleted) lines.push(`DELETED\t${rel}`);
  for (const rel of decision.inventory) lines.push(`INVENTORY\t${rel}`);
  process.stdout.write(lines.join("\n") + "\n");
  return 0;
}

if (require.main === module) {
  let code = 4;
  try {
    code = main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`${NAME}: ${(e && e.message) || e}\n`);
    if (e instanceof BaselineError) code = 11;
  }
  process.exit(code);
}

module.exports = { main };
