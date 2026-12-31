"use strict";
// Shared by the two SessionStart hooks (#3380): the payload fields they use, and the session's start context.

const fs = require("fs");
const path = require("path");
const { readHookInput, readFailOpenDiagnostic } = require("../lib/read-stdin");
const { normalizeCwd } = require("../lib/path-normalize");
const { branchByFs } = require("../lib/main-worktree/fs-head");

const stringOrNull = (v) => (typeof v === "string" ? v : null);

// readSessionStartInput(hookName, consequence) -> {sessionId, model, source, transcriptPath, agentId, cwd}; every
// field is null on a broken payload, reported in one stderr line (fail-open).
function readSessionStartInput(hookName, consequence) {
  const r = readHookInput();
  if (r.kind !== "ok") {
    try {
      fs.writeSync(2, readFailOpenDiagnostic(hookName, r, consequence) + "\n");
    } catch (_) { /* fail-open */ }
  }
  const input = r.kind === "ok" && r.input && typeof r.input === "object" ? r.input : {};
  return {
    sessionId: input.session_id || null,
    model: input.model ?? null,
    source: input.source ?? null,
    transcriptPath: input.transcript_path ?? null,
    agentId: input.agent_id ?? null,
    cwd: stringOrNull(input.cwd),
  };
}

// startContext() -> {cwd, git_branch}: getCurrentContext without its git spawn.
function startContext() {
  const dir = process.env.CLAUDE_PROJECT_DIR;
  const cwd = path.resolve(normalizeCwd(dir) || dir || process.cwd());
  return { cwd, git_branch: branchByFs(cwd) };
}

module.exports = { readSessionStartInput, startContext };
