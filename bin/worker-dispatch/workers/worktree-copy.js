"use strict";
// bin/worker-dispatch/workers/worktree-copy.js — Stage 2 worker, replaces agents/worktree-copy-worker.md.
// Three CLIs in sequence: enumerate, copy, write notes. The agent's classification step is
// dropped: .worktreeinclude, applied by bin/worktree-copy-include.js, is the one mechanism
// that decides what is copied, so secret-file protection stays the include filter's duty.
// The two root fields may appear in the payload for contract parity only; the
// resolved anchors win, so a caller path never redirects which agents repo the CLIs come from.

const { run: spawnRun } = require("../spawn");
const { tryWriteLog } = require("../worker-log");
const { recursionExcludePathspecs } = require("../../../hooks/lib/worktree-copy");
const { reportTotal } = require("../../../hooks/lib/worktree-copy-report");

const GIT_TIMEOUT_MS = 120000;
const COPY_TIMEOUT_MS = 300000;
const NOTES_TIMEOUT_MS = 60000;

function countNulSeparated(text) {
  return String(text || "")
    .split("\0")
    .filter((s) => s !== "").length;
}

function firstLine(text) {
  return (String(text || "").split("\n").find((l) => l.trim() !== "") || "").trim();
}

// Step 1 — inventory. Its only remaining consumer is the log and this
// precondition check: git at TARGET_MAIN_ROOT cannot enumerate its own ignored files
// means nothing downstream is trustworthy either.
function inventory(ctx) {
  const counts = {};
  const pathspecs = recursionExcludePathspecs(ctx.anchors.targetMainRoot);
  for (const [key, extra] of [["ignored", ["--ignored"]], ["untracked", []]]) {
    const res = spawnRun(ctx.entry, {
      anchors: ctx.anchors,
      command: "git",
      args: ["ls-files", "--others", ...extra, "--exclude-standard", "-z", ...pathspecs],
      cwd: ctx.anchors.targetMainRoot,
      timeoutMs: GIT_TIMEOUT_MS,
    });
    if (res.timedOut) return { error: `git ls-files (${key}) exceeded its time budget or the 32 MiB output limit` };
    if (res.spawnError !== null) return { error: `git could not run: ${res.spawnError}` };
    if (res.status !== 0) return { error: firstLine(res.stderr) || `git ls-files exited ${res.status}` };
    counts[key] = countNulSeparated(res.stdout);
  }
  return { counts };
}

// Step 3 — the copy itself. Failures here are non-fatal by contract: a worktree
// missing some gitignored state is recoverable by hand, so the caller is told
// `partial` and given the log rather than being stopped.
function copyInclude(ctx, worktreePath) {
  let res = null;
  try {
    res = spawnRun(ctx.entry, {
      anchors: ctx.anchors,
      command: "node",
      script: "includeFilter",
      args: ["--target-main-root", ctx.anchors.targetMainRoot, "--worktree-path", worktreePath, "--bounded-output"],
      cwd: ctx.anchors.targetMainRoot,
      timeoutMs: COPY_TIMEOUT_MS,
    });
  } catch (e) {
    return { copiedJson: "", result: null, error: e && e.message ? e.message : "could not start the copy CLI" };
  }

  if (res.timedOut) return { copiedJson: "", result: null, error: "the copy CLI exceeded its budget" };
  if (res.spawnError !== null) return { copiedJson: "", result: null, error: `node could not run: ${res.spawnError}` };

  const raw = String(res.stdout || "").trim();
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch (_e) {
    parsed = null;
  }
  if (parsed === null || typeof parsed !== "object") {
    return {
      copiedJson: "",
      result: null,
      error: `the copy CLI did not return JSON${res.status === 0 ? "" : ` (exit ${res.status})`}: ${firstLine(res.stderr)}`,
    };
  }

  // A non-zero exit with parseable output still carries a usable copied list —
  // keep it, and let the error text explain the partial status.
  const error = res.status === 0 ? null : `the copy CLI exited ${res.status}: ${firstLine(res.stderr)}`;
  return { copiedJson: raw, result: parsed, error };
}

// Step 3b — sibling worktrees declared in intent.md. The CLI is fail-open by
// design (missing file prints `[]`), so only a spawn-level failure is reported.
function siblingWorktrees(ctx, sessionId) {
  if (sessionId === "") return "[]";
  let intentPath;
  try {
    // Every generation of a session chain reads <first_session_id>-intent.md (#2633, #2748).
    const { resolvePlanArtifactOwner } = require("../../../hooks/workflow-state/plan-artifact-owner");
    intentPath = resolvePlanArtifactOwner(sessionId, "intent", undefined, { plansDir: ctx.anchors.plansDir }).path;
  } catch (_e) {
    return "[]"; // fail-open: an unresolvable intent declares no sibling
  }
  try {
    const res = spawnRun(ctx.entry, {
      anchors: ctx.anchors,
      command: "node",
      script: "parseWorktrees",
      args: [intentPath],
      cwd: ctx.anchors.targetMainRoot,
      timeoutMs: NOTES_TIMEOUT_MS,
    });
    const out = String(res.stdout || "").trim();
    return res.status === 0 && out !== "" ? out : "[]";
  } catch (_e) {
    return "[]";
  }
}

// Step 4 — WORKTREE_NOTES.md. The one fatal step: /worktree-start and
// /worktree-end both key off this file, so a missing one is not a degraded
// worktree but an unusable one.
function writeNotes(ctx, worktreePath, branch, sessionId, copiedJson, siblingJson) {
  let res = null;
  try {
    res = spawnRun(ctx.entry, {
      anchors: ctx.anchors,
      command: "node",
      script: "writeNotes",
      args: [ctx.anchors.targetMainRoot, worktreePath, branch, "", sessionId],
      cwd: ctx.anchors.targetMainRoot,
      timeoutMs: NOTES_TIMEOUT_MS,
      extraEnv: { COPIED_JSON: copiedJson, SIBLING_WORKTREES_JSON: siblingJson },
    });
  } catch (e) {
    return e && e.message ? e.message : "could not start the notes CLI";
  }
  if (res.timedOut) return "the notes CLI exceeded its budget";
  if (res.spawnError !== null) return `node could not run: ${res.spawnError}`;
  if (res.status !== 0) return firstLine(res.stderr) || `the notes CLI exited ${res.status}`;
  return null;
}

function sectionLines(report, key, label) {
  const listed = Array.isArray(report[key]) ? report[key] : [];
  const omitted = reportTotal(report, key) - listed.length;
  const lines = listed.map((item) => `  ${label}: ${item}`);
  if (omitted > 0) lines.push(`  (+${omitted} more ${key}, not listed)`);
  return lines;
}

function run(payload, ctx) {
  const { anchors } = ctx;
  const worktreePath = payload.worktree_path;
  const branch = payload.branch;
  const sessionId = typeof payload.session_id === "string" ? payload.session_id : "";

  const inv = inventory(ctx);
  if (inv.error !== undefined) {
    return { status: "failed", summary: `inventory failed: ${inv.error}`, artifactPath: "(none)" };
  }

  const copy = copyInclude(ctx, worktreePath);
  const report = copy.result || {};
  const total = (key) => reportTotal(report, key);
  const issues = total("denied") + total("errors") + (copy.error === null ? 0 : 1);
  const blocked = Number.isInteger(report.recursionBlocked) && report.recursionBlocked >= 0 ? report.recursionBlocked : 0;

  const siblingJson = siblingWorktrees(ctx, sessionId);

  const notesError = writeNotes(ctx, worktreePath, branch, sessionId, copy.copiedJson, siblingJson);
  if (notesError !== null) {
    return {
      status: "failed",
      summary: `WORKTREE_NOTES.md write failed: ${notesError}`,
      artifactPath: "(none)",
    };
  }

  const status = issues === 0 ? "complete" : "partial";
  const summary =
    `${total("copied")} files copied; WORKTREE_NOTES.md written` +
    (issues === 0 ? "" : `; ${issues} copy issue(s) — see the log`);

  // Log write is best-effort: the worktree is already correctly populated, and
  // losing the log must not downgrade a completed copy to a failure.
  const written = tryWriteLog(
    ctx,
    "worktree-copy-worker.log",
    [
      `target-main-root: ${anchors.targetMainRoot}`,
      `worktree: ${worktreePath}`,
      `branch: ${branch}`,
      `session-id: ${sessionId === "" ? "(none)" : sessionId}`,
      `ignored files in main: ${inv.counts.ignored}`,
      `untracked files in main: ${inv.counts.untracked}`,
      `copied: ${total("copied")}`,
      `skipped: ${total("skipped")}`,
      `denied: ${total("denied")}`,
      `errors: ${total("errors")}`,
      `recursion guard blocked: ${blocked}`,
      `sibling worktrees: ${siblingJson}`,
      ...sectionLines(report, "copied", "copied"),
      ...(copy.error === null ? [] : [`  ${copy.error}`]),
      ...sectionLines(report, "denied", "denied"),
      ...sectionLines(report, "errors", "error"),
      "",
    ].join("\n")
  );

  return { status, summary, artifactPath: written };
}

module.exports = { run, countNulSeparated, copyInclude, writeNotes };
