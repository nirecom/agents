#!/usr/bin/env node
// Claude Code SessionStart hook: create/inherit workflow state and clean up zombie state files

const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawnSync } = require("child_process");
const { cleanupZombies, createInitialState, writeState, readState,
        getCurrentContext, resolveInheritanceUpstream, listRecentContextCandidates,
        reconcileEffectiveState, getStatePath, VALID_STEPS } = require("./workflow-state");
const { applyInheritance } = require("./workflow-state/inheritance/apply");
const { decideInheritanceGranularity } = require("./workflow-state/inheritance/granularity");
const { SESSION_ID_ANNOUNCE_PREFIX } = require("./lib/session-announce");
const settingsDrift = require("./lib/settings-drift");
const { getConvLangInjection } = require("./lib/conv-lang");

const { readHookInput, readFailOpenDiagnostic } = require("./lib/read-stdin");
const { createDeadline } = require("./lib/hook-deadline");

// Must equal the settings.json SessionStart timeout (seconds) x 1000. Every child spawn
// and the snapshot repair take a slice of this one budget, leaving TAIL_RESERVE_MS spare.
const HOOK_TIMEOUT_MS = 5000;
const TAIL_RESERVE_MS = 400;
const dl = createDeadline({ hookTimeoutMs: HOOK_TIMEOUT_MS });

const hookInput = readHookInput();
if (hookInput.kind !== "ok") {
  try {
    fs.writeSync(2, readFailOpenDiagnostic("session-start", hookInput, "session id not recorded") + "\n");
  } catch (e) {}
}

let sessionId;
let modelHint = null;
// #1305: `source` and `transcript_path` are the two payload fields inheritance
// is keyed on — only a continuation may inherit, and the transcript is where its
// ancestry is read from. `agent_id` marks a subagent, which never inherits.
let sessionSource = null;
let transcriptPath = null;
let agentId = null;
let hookCwd = null;
try {
  const input = hookInput.input;
  sessionId = input.session_id;
  hookCwd = typeof input.cwd === "string" ? input.cwd : null;
  // Layer① of model identification — kept as a bare value, not the whole input,
  // so nothing else in this hook can start depending on the payload shape.
  modelHint = input.model ?? null;
  sessionSource = input.source ?? null;
  transcriptPath = input.transcript_path ?? null;
  agentId = input.agent_id ?? null;
} catch (e) {
  // Fail-open: malformed input — continue without setting session ID
}

// --- BEGIN temporary: legacy session-id relay lines -> purged migration added 2026-10-03 ---
// deletion-condition: remove after 2027-01-01 together with hooks/lib/temporary-migrations/legacy-session-id-relay-purge.js, tests/hooks/legacy-session-id-relay-purge.sh and their two entries under [TOMBSTONE_EXEMPT] in bin/check-session-id-ssot/path-tables.txt
try {
  require("./lib/temporary-migrations/legacy-session-id-relay-purge").purgeLegacyRelayLines();
} catch (e) { /* fail-open */ }
// --- END temporary: legacy session-id relay lines -> purged migration ---

// Create initial state file if session_id is available (with inheritance logic)
let inheritedFromSessionId = null;
let inheritanceResult = null;
let stateWriteError = null;
// #1305 reporting surface — see the SD-4 block near the bottom of this file.
let inheritDecision = null;
let inheritCandidateSid = null;
let adoptCandidate = null;
if (sessionId) {
  try {
    const existing = readState(sessionId);
    if (!existing) {
      let ctx;
      try { ctx = getCurrentContext(); }
      catch (e) { ctx = { cwd: process.cwd(), git_branch: null }; }

      // #1305: inheritance is keyed on PROVABLE DESCENT, not on cwd+branch.
      // resolveInheritanceUpstream owns every gate; this hook only reports.
      let inherited = null;
      try {
        const verdict = resolveInheritanceUpstream({
          sessionId, source: sessionSource, transcriptPath, ctx, agentId,
        });
        inherited = verdict.upstream;
        inheritDecision = verdict.decision;
        inheritCandidateSid = verdict.candidateSessionId;
      } catch (e) { inherited = null; }

      // A `startup` session is the true crash-resume case: nothing is inherited,
      // but a resumable same-context session is surfaced so the user can adopt it
      // explicitly.
      if (inheritDecision === "startup-no-lineage") {
        try {
          const candidates = listRecentContextCandidates(ctx) || [];
          adoptCandidate = candidates.length > 0 ? candidates[0] : null;
        } catch (e) { adoptCandidate = null; }
      }

      // The new session ALWAYS starts from a clean initial state: its own
      // session_start_context, its own created_at, and an empty stream (#1733).
      // #929: thread the transcript path into session_start_context so the
      // supervisor codex engines can locate the transcript later.
      ctx.transcript_path = transcriptPath;
      const newState = createInitialState(sessionId, ctx);
      // Fail-open on the hook, but NEVER silently: a throw here means no state
      // file exists for this session at all (total workflow-state loss).
      try {
        writeState(sessionId, newState);
      } catch (e) {
        stateWriteError = (e && e.message) || String(e);
        try {
          process.stderr.write(`session-start: writeState failed for ${sessionId}: ${stateWriteError}\n`);
        } catch (_) {}
      }

      if (inherited && !stateWriteError) {
        try {
          const granularity = decideInheritanceGranularity(ctx.cwd, inherited);
          inheritanceResult = applyInheritance(sessionId, newState.created_at, inherited.session_id, { granularity });
          inheritedFromSessionId = inherited.session_id;
        } catch (e) {
          stateWriteError = (e && e.message) || String(e);
          // A stale approval no longer throws (#2633-1 reverts it in the copy), so a
          // throw here means the upstream stream is broken or unreadable. Leave NO
          // state file: the base file written above would otherwise survive as an
          // orphan asserting a clean, legitimately-created state (#1133/#1148).
          try { fs.unlinkSync(getStatePath(sessionId)); } catch (_) {}
          try {
            process.stderr.write(`session-start: inheritance failed for ${sessionId}: ${stateWriteError}\n`);
          } catch (_) {}
        }
      }
    }
  } catch (e) {
    // Fail-open
  }
}

// #3166: repair the ignore layers before any later step can run out the host's hook timeout.
let repoIgnoreLines = [];
try {
  const repoIgnoreRepair = require("./session-start/repo-ignore-repair");
  repoIgnoreLines = repoIgnoreRepair.runRepoIgnoreRepair({ cwd: hookCwd || process.cwd(), deadline: dl, reserveMs: TAIL_RESERVE_MS }) || [];
} catch (_e) { /* fail-open */ }

// Freeze which model drives this session, and with it the verbose-prompt flag.
// Must run AFTER the state file exists so the record lands in this session's own
// state rather than in a file created for it. Write-once — no-op when the hook
// payload carried no identifier. Skipped when the state file was refused:
// appendEvents would recreate the very file the refusal deleted.
if (sessionId && !stateWriteError) {
  try {
    const { resolveModelId } = require("./lib/model-identity");
    const { recordSessionModel } = require("./workflow-state");
    const resolved = resolveModelId({ model: modelHint });
    if (resolved) recordSessionModel(sessionId, resolved);
  } catch (e) { /* fail-open */ }
}

// #2668: whether SessionStart output may carry sessionTitle is unverified, so a resume (or a /clear, #3056) only arms the
// mark with its source; the first UserPromptSubmit gives the name again (user-prompt-submit-issue-title/title.js).
if (sessionId && (sessionSource === "resume" || sessionSource === "clear") && !stateWriteError) {
  try {
    const { SESSION_ID_VALID_RE } = require("./workflow-state");
    if (typeof sessionId === "string" && SESSION_ID_VALID_RE.test(sessionId)) {
      require("./lib/session-name").armResumeMark(sessionId, sessionSource);
    }
  } catch (e) { /* fail-open */ }
}

// --- BEGIN temporary: plans-dir control files -> workflow control dir migration added 2026-09-28 ---
// deletion-condition: remove after 2026-12-28 (release + 3 months) together with hooks/lib/temporary-migrations/control-dir-split/, bin/migrate-control-dir and the legacy-argument shims; keep guard (c) until then
try {
  require("./lib/temporary-migrations/control-dir-split").migrateAll({ budgetMs: 2000 });
} catch (e) { /* best-effort */ }
// --- END temporary: plans-dir control files -> workflow control dir migration ---

// Clean up zombie files: session markers after 7 days, state files after 30 days
try {
  cleanupZombies(7);
} catch (e) {
  // Fail-open
}

// Build workflow status block for additionalContext
function buildWorkflowStatus(sessionId) {
  const state = sessionId ? readState(sessionId) : null;
  const statusLines = ["# Workflow status (this session)"];
  let nextAction = "run /workflow-init to initialize the session state";

  if (state && state.steps) {
    // Display the derived view (#1681) so the status block agrees with what the
    // gates enforce. When derivation changes a step, the recorded value is shown
    // alongside it — the record is still the audit trail. Fail-open: any failure
    // falls back to the raw record.
    let snapshot = null;
    try {
      const repoDir = process.env.CLAUDE_PROJECT_DIR;
      const { resolveSessionProfile } = require("./workflow-state/session-profile");
      snapshot = reconcileEffectiveState(state, sessionId, {
        resolveAll: true,
        repoDir,
        profile: resolveSessionProfile(state, sessionId, { repoDir }),
      });
    } catch (e) { snapshot = null; }
    for (const step of VALID_STEPS) {
      const raw = (state.steps[step] || {}).status || "pending";
      const eff = (snapshot && snapshot.steps && snapshot.steps[step])
        ? snapshot.steps[step].status
        : raw;
      statusLines.push(
        eff === raw ? `- ${step}: ${eff}` : `- ${step}: ${eff} (recorded: ${raw})`
      );
    }
  } else {
    for (const step of VALID_STEPS) {
      statusLines.push(`- ${step}: pending`);
    }
  }

  // Call next-step for next-action hint (fail-open).
  if (sessionId) {
    try {
      const t = dl.sliceMs(3000, TAIL_RESERVE_MS);
      if (t > 0) {
        const r = require("./lib/next-step-spawn").spawnNextStep(["--session", sessionId], { timeout: t });
        if (r && r.status === 0 && r.stdout) {
          let nextStepAction = "";
          let nextStepHint = "";
          for (const line of r.stdout.split("\n")) {
            const m = line.match(/^(\w+)=(?:'([^']*)'|(.*))$/);
            if (m) {
              if (m[1] === "ACTION") nextStepAction = m[2] !== undefined ? m[2] : (m[3] || "");
              if (m[1] === "NEXT_HINT") nextStepHint = m[2] !== undefined ? m[2] : (m[3] || "");
            }
          }
          if (nextStepAction === "done") {
            nextAction = "All steps complete. Run /session-close.";
          } else if (nextStepHint) {
            nextAction = nextStepHint;
          }
        }
      }
    } catch (e) { /* fail-open */ }
  }

  statusLines.push("");
  statusLines.push(`NEXT ACTION: ${nextAction}`);

  // Resume hint — non-fatal, fail-open.
  try {
    const detectBin = path.join(__dirname, "..", "bin", "resume-session-detect");
    const t = dl.sliceMs(3000, TAIL_RESERVE_MS);
    if (t > 0 && fs.existsSync(detectBin)) {
      const r = spawnSync(
        process.execPath, [detectBin],
        { encoding: "utf8", timeout: t, stdio: ["ignore", "pipe", "ignore"], windowsHide: true }
      );
      if (r.status === 0 && r.stdout) {
        let parsed = null;
        try { parsed = JSON.parse(r.stdout.trim()); } catch (_) { /* fail-open */ }
        if (parsed && parsed.type && parsed.type !== "none") {
          statusLines.push("");
          statusLines.push("RESUME HINT: Workflow may be mid-step. Run /resume-session to inspect and resume.");
        }
      }
    }
  } catch (e) { /* fail-open */ }

  return statusLines.join("\n");
}

// SessionStart hooks must output valid JSON
const lines = [];
let anchorCount = 0;
if (sessionId) {
  // The routed path (#2511): a legacy-root session's file is named where it really lives.
  let statePath = null;
  try { statePath = getStatePath(sessionId); } catch (_) { /* invalid sid: omit the line */ }
  // This line is itself lineage evidence: a compacted / forked transcript copies
  // the attachment forward, which is how readLineageAncestors recovers the
  // ancestor when no forkedFrom row exists. SSOT for the wording: lib/session-announce.
  lines.push(`${SESSION_ID_ANNOUNCE_PREFIX}${sessionId}`);
  if (statePath) lines.push(`State file: ${statePath}`);
  anchorCount = lines.length;
  const { buildInheritanceNotice } = require("./session-start/inheritance-notice");
  for (const line of buildInheritanceNotice({
    sessionId, sessionSource, inheritedFromSessionId, inheritanceResult,
    inheritCandidateSid, inheritDecision, adoptCandidate,
  })) {
    lines.push(line);
  }
  if (stateWriteError) {
    lines.push(
      `WARNING: workflow state file could NOT be created for this session — ${stateWriteError}. ` +
      `Workflow step state is not persisted; run /workflow-init to re-establish it.`
    );
  }
}
lines.push("");
lines.push(buildWorkflowStatus(sessionId));
if (Array.isArray(repoIgnoreLines) && repoIgnoreLines.length > 0) lines.push("", ...repoIgnoreLines);
try { lines.push(...require("./session-start/pm-inbox").pmInboxLines(sessionId, dl.sliceMs(2000, TAIL_RESERVE_MS))); } catch (_e) { /* fail-open */ }
try {
  const d = settingsDrift.detectDrift({ homeDir: os.homedir() });
  if (d.drifted) {
    const r = d.missing ? "assembled file missing"
      : d.broken ? ("parse error: " + d.reason)
      : "missing entries (permissions or hooks)";
    lines.push("");
    lines.push("WARNING: ~/.claude/settings.json drift detected — run: node \"" + path.join(__dirname, "..", "install", "assemble-settings.js") + "\"");
    lines.push("  reason: " + r);
  }
} catch (_e) { /* fail-open */ }
// #2221: repair Windows-form PATH lines in the shell snapshots (warn on what stays broken).
try {
  const { buildShellSnapshotNotice } = require("./lib/shell-snapshot-repair");
  const snap = buildShellSnapshotNotice({ homeDir: os.homedir(), source: sessionSource, deadline: dl });
  if (snap.length > 0) {
    lines.push("");
    for (const l of snap) lines.push(l);
  }
} catch (_e) { /* fail-open */ }
try {
  const convLang = getConvLangInjection();
  if (convLang) lines.push(convLang);
} catch (_e) { /* fail-open */ }
// The hardening line, only when the model is already known and matched.
try {
  const { getVerbosePromptInjection } = require("./lib/verbose-prompt");
  const verbosePrompt = getVerbosePromptInjection(sessionId);
  if (verbosePrompt) lines.push(verbosePrompt);
} catch (_e) { /* fail-open */ }
let pm = null;
try {
  const D = require("./lib/pm-instructions/delivery");
  const p = D.prepare(sessionId, { deadline: dl, reserveMs: TAIL_RESERVE_MS, cwd: hookCwd });
  // A PM whose duties could not be assembled is told so; silence would look like a session with no role.
  pm = p.kind === "failed" ? D.fallbackNote(p.reason) : p.face || p.text || null;
} catch (_e) { /* fail-open */ }
// #3280: this turn already carries every reinject payload, so the call count restarts here; after
// /compact the PM block is also armed to ride the next turn once (#3056).
try { const R = require("./lib/periodic-reinject"); if (sessionSource === "compact") R.armOnce(sessionId, ["pm"]); else R.resetCount(sessionId); } catch (_e) { /* fail-open */ }
try { if (sessionSource === "clear") require("./pm-session/clear-handover").arm(sessionId); } catch (_e) { /* fail-open */ }
const additionalContext = require("./lib/hook-output-budget").finishOutput(lines, anchorCount, pm, sessionId, { split: true });
// Claude Code drops a top-level additionalContext without an error: the model gets only this nested form.
console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } }));
