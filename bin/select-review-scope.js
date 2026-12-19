#!/usr/bin/env node
"use strict";

// bin/select-review-scope.js — /review-tests RT-2 scope selection (#2327).
// Usage: select-review-scope.js --session <sid> --worktree <path-or-empty>
// Stdout, one item per line: SCOPE=<full|delta>, REASON=<...> (vocabulary:
// hooks/workflow-gate/review-scope-delta.js), REVIEW\t<abs>,
// DELETED\t<rel>, INVENTORY\t<rel>.
// Exit: 0 ok; 2 usage / malformed session id; 4 input error (manifest failure, or a
// REVIEW path missing from the worktree — the #1455 deterministic pre-check).
// Side effect (#2842): writes / clears the unreviewed control marker (recordUnreviewedEvidence).

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { SESSION_ID_VALID_RE } = require("../hooks/workflow-state/state-io/core");
const { readState, recordReviewTestsUnreviewed, clearReviewTestsUnreviewed } = require("../hooks/workflow-state/state-io");
const { resolveSessionWorktreePath } = require("../hooks/workflow-state/resolve-worktree-path");
const { computeReviewScopeManifest, computeVerifySide, fingerprintOfScope, isValidRecordedManifest } = require("../hooks/workflow-gate/review-tests-evidence");
const { latestRecordedManifest, decideReviewScope } = require("../hooks/workflow-gate/review-scope-delta");
const { toWindowsPath } = require("../hooks/lib/branch-diff");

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

// #2842: a full selection leaves "not reviewed yet" evidence (the wrapper deletes it right before
// it launches the review), so WARNINGS_ACCEPTED has an exit when /review-tests stops before RT-3.
// A delta selection clears it. Fail-open: a failed write only leaves the old stuck state.
function recordUnreviewedEvidence(sid, decision, manifest) {
  try {
    const fingerprint = fingerprintOfScope(manifest);
    if (decision.scope !== "full") clearReviewTestsUnreviewed(sid);
    else if (fingerprint) {
      recordReviewTestsUnreviewed(sid, { origin: `scope-full:${decision.reason}`, fingerprint });
    }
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
  // #3193 D2/D3: the scope compares against the recorded head (verify side); a recorded head that is
  // no ancestor reviews the record side's scope in full (no-record). The unreviewed evidence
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
  const current = verify.notAncestor ? recordSide : verify;
  const decision = !state
    ? { ...decideReviewScope(null, current), reason: "no-state" }
    : decideReviewScope(verify.notAncestor ? null : recorded, current);

  const root = slash(worktree);
  const abs = (rel) => `${root}/${rel}`;
  const missing = decision.review.filter((rel) => !fs.existsSync(path.join(worktree, rel)));
  if (missing.length > 0) {
    for (const rel of missing) process.stderr.write(`${NAME}: review input missing from worktree: ${abs(rel)}\n`);
    return 4;
  }

  if (state) recordUnreviewedEvidence(args.session, decision, recordSide);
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
  }
  process.exit(code);
}

module.exports = { main };
