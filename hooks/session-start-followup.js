#!/usr/bin/env node
"use strict";
// Claude Code SessionStart hook, the second of two (#3380): the repairs and the lines that need a child process.
// Claude Code runs it in parallel with session-start.js, which alone creates the workflow state: this hook waits for
// that state, never creates it, and leaves the lines that need it out when it does not appear.

const os = require("os");
const path = require("path");
const { cleanupZombies, listRecentContextCandidates, VALID_STEPS } = require("./workflow-state");
const { createDeadline } = require("./lib/hook-deadline");
const { readSessionStartInput, startContext } = require("./session-start/input");
const { derivedStatusLines, readStateOrNull, recordedOf } = require("./session-start/workflow-status");
const { nextActionLine, resumeHintLines } = require("./session-start/next-action");

// Must equal the settings.json SessionStart timeout (seconds) x 1000. Every child spawn, the wait and the snapshot
// repair take a slice of this one budget, leaving TAIL_RESERVE_MS spare.
const HOOK_TIMEOUT_MS = 5000;
const TAIL_RESERVE_MS = 400;
const POLL_MS = 50;
const dl = createDeadline({ hookTimeoutMs: HOOK_TIMEOUT_MS });

const input = readSessionStartInput("session-start-followup", "session follow-up lines not printed");
const { sessionId, source } = input;
const hookCwd = input.cwd || process.cwd();
const lines = [];

// waitForState() -> the state session-start.js writes, or null. A resume / compact may first run the inheritance
// child, so it gets the longer wait.
function waitForState() {
  if (!sessionId) return null;
  const until = Date.now() + (source === "resume" || source === "compact" ? dl.sliceMs(3000, 1000) : dl.sliceMs(1000, 1500));
  for (;;) {
    const state = readStateOrNull(sessionId);
    if (state || Date.now() >= until) return state;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, POLL_MS);
  }
}

// A startup session inherits nothing, so a resumable session of the same cwd and branch is named for the user to
// adopt; a session that has already moved on needs no offer.
function adoptLines(state) {
  if (source !== "startup" || input.agentId) return [];
  if (VALID_STEPS.some((step) => recordedOf(state, step) !== "pending")) return [];
  const candidates = (listRecentContextCandidates(startContext()) || []).filter((c) => c.sessionId !== sessionId);
  if (candidates.length === 0) return [];
  return require("./session-start/inheritance-notice").buildInheritanceNotice({
    sessionId, sessionSource: source, inheritDecision: "startup-no-lineage", adoptCandidate: candidates[0],
  });
}

function driftLines() {
  const d = require("./lib/settings-drift").detectDrift({ homeDir: os.homedir() });
  if (!d.drifted) return [];
  const reason = d.missing ? "assembled file missing"
    : d.broken ? `parse error: ${d.reason}`
      : "missing entries (permissions or hooks)";
  return [
    "",
    `WARNING: ~/.claude/settings.json drift detected — run: node "${path.join(__dirname, "..", "install", "assemble-settings.js")}"`,
    `  reason: ${reason}`,
  ];
}

// ownerPmLines() -> the duties toward the PM that owns this session's issue. The PM role's own block, and the note
// that it could not be assembled, are session-start.js's.
function ownerPmLines() {
  const { readRawState } = require("./workflow-state/state-io");
  if (require("./pm-session/schema").isActivePm(readRawState(sessionId))) return [];
  const p = require("./lib/pm-instructions/delivery").prepare(sessionId, { deadline: dl, reserveMs: TAIL_RESERVE_MS, cwd: input.cwd });
  return p.kind === "workflow" ? [p.text] : [];
}

function add(produce) {
  try {
    lines.push(...(produce() || []));
  } catch (_) { /* fail-open */ }
}

// --- BEGIN temporary: legacy session-id relay lines -> purged migration added 2026-10-03 ---
// deletion-condition: remove after 2027-01-01 together with hooks/lib/temporary-migrations/legacy-session-id-relay-purge.js, tests/hooks/legacy-session-id-relay-purge.sh and their two entries under [TOMBSTONE_EXEMPT] in bin/check-session-id-ssot/path-tables.txt
try {
  require("./lib/temporary-migrations/legacy-session-id-relay-purge").purgeLegacyRelayLines();
} catch (e) { /* fail-open */ }
// --- END temporary: legacy session-id relay lines -> purged migration ---

// #3166: repair the ignore layers before any later step can run out the hook timeout.
let ignoreLines = [];
try {
  const { runRepoIgnoreRepair } = require("./session-start/repo-ignore-repair");
  ignoreLines = runRepoIgnoreRepair({ cwd: hookCwd, deadline: dl, reserveMs: TAIL_RESERVE_MS }) || [];
} catch (_) { /* fail-open */ }

// Session markers after 7 days, state files after 30 days.
try {
  cleanupZombies(7);
} catch (_) { /* fail-open */ }

const state = waitForState();
if (state) {
  add(() => adoptLines(state));
  // A session brought back after a failed handover starts in the main worktree (#3334), whose evidence is not its own.
  const worktree = require("./workflow-state/resolve-worktree-path").resolveSessionWorktreePath(sessionId);
  add(() => derivedStatusLines(state, sessionId, worktree));
  add(() => ["", nextActionLine(sessionId, dl, TAIL_RESERVE_MS, worktree)]);
  add(() => resumeHintLines(dl, TAIL_RESERVE_MS));
  add(() => require("./session-start/cron-jobs-requests").run({ sessionId, cwd: hookCwd, deadline: dl, reserveMs: TAIL_RESERVE_MS }));
}
if (ignoreLines.length > 0) lines.push("", ...ignoreLines);
add(() => require("./session-start/pm-inbox").pmInboxLines(sessionId, dl.sliceMs(2000, TAIL_RESERVE_MS)));
add(driftLines);
// #2221: repair Windows-form PATH lines in the shell snapshots (warn on what stays broken).
add(() => {
  const snap = require("./lib/shell-snapshot-repair").buildShellSnapshotNotice({ homeDir: os.homedir(), source, deadline: dl });
  return snap.length > 0 ? ["", ...snap] : [];
});
if (state) add(ownerPmLines);

console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: lines.join("\n") } }));
