"use strict";
// Helpers shared by the pre-commit checks (#2507): cfgDir-relative module loading, git in the
// repo under commit, a captured stdout/stderr pair for in-process CLI modules, and the
// WORKFLOW_OFF / WORKTREE_OFF session-marker probe.

const path = require("path");
const { spawnSync } = require("../../lib/limited-child-process");
const { toWindowsPath } = require("../../lib/branch-diff");
const { linesOf } = require("../output");

const GIT_TIMEOUT_MS = 60000;

// fromCfg(cfgDir, rel) — the module at <cfgDir>/<rel>; a missing module throws.
function fromCfg(cfgDir, rel) {
  return require(path.join(toWindowsPath(cfgDir), rel));
}

function git(cwd, args, { env, input, encoding = "utf8" } = {}) {
  const r = spawnSync("git", args, { cwd: toWindowsPath(cwd), env: env || process.env, input, encoding, timeout: GIT_TIMEOUT_MS, maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  return { ok: !r.error && r.status === 0, status: r.status, stdout: r.stdout || "", stderr: r.stderr || "", error: r.error };
}

// captureStreams() — { stdout, stderr, text(), textOf(stream) }: both streams write into one buffer, as
// 2>&1 does; textOf("stdout" | "stderr") gives what one of them wrote.
function captureStreams() {
  const chunks = [];
  const sink = (stream) => ({ write: (c) => { chunks.push({ stream, text: Buffer.isBuffer(c) ? c.toString("utf8") : String(c) }); return true; } });
  const join = (list) => list.map((c) => c.text).join("");
  return { stdout: sink("stdout"), stderr: sink("stderr"), text: () => join(chunks), textOf: (stream) => join(chunks.filter((c) => c.stream === stream)) };
}

// The stdout lines of a blocking checker that name no violation: counts, guidance, informational lines.
// Each is anchored to the checker's own wording, for a violation line may quote any text after its path.
const NOT_A_VIOLATION = [
  /^(?:check-[a-z-]+: )?\d+ (?:[a-z-]+ )*violation\(s\)[.;] /,
  /^Retired session-id relay names reintroduced \(\d+\)\. /,
  /^Direct session-id env reads bypass the SSOT resolver \(\d+\)\.$/,
  /^Call resolveSessionId\(\) instead, or add an inline waiver:$/,
  /^ {2}\/\/ session-id-ssot: waived \(<role>\) /,
  /^See docs\/architecture\/claude-code\/session-id-resolution\.md\.$/,
  /^EXCEPTED \S+: /,
  /^N-(?:candidate|baseline-stale|baseline-bootstrap): /,
  /^## Prompt Extraction Review: /,
];

// violationRow(cap, what) — { violations, notes } of a checker that ended rc 1 (#3085). Violations go
// to stdout, so every stderr line is a note; `what` stands in when no violation line is left.
function violationRow(cap, what) {
  const filled = (stream) => linesOf(cap.textOf(stream)).filter((l) => l.trim() !== "");
  const isNote = (l) => NOT_A_VIOLATION.some((re) => re.test(l));
  const lines = filled("stdout");
  const found = lines.filter((l) => !isNote(l));
  if (found.length === 0) found.push(what);
  return { violations: found.map((text) => ({ text })), notes: [...lines.filter(isNote), ...filled("stderr")] };
}

// withQuietStderr(fn) — runs fn with process.stderr writes dropped (the bash probe ran 2>/dev/null).
function withQuietStderr(fn) {
  const real = process.stderr.write;
  process.stderr.write = () => true;
  try {
    return fn();
  } finally {
    process.stderr.write = real;
  }
}

// probeMarker(cfgDir, off) -> 0 when off(markers, sid) holds, 2 when not or without a session, 3 probe error.
function probeMarker(cfgDir, off) {
  try {
    return withQuietStderr(() => {
      const { resolveSessionId } = fromCfg(cfgDir, "hooks/workflow-state.js");
      const markers = fromCfg(cfgDir, "hooks/lib/session-markers.js");
      const sid = resolveSessionId();
      if (!sid) return 2;
      return off(markers, sid) ? 0 : 2;
    });
  } catch {
    return 3;
  }
}

// sessionMarkerOff(cfgDir) — WORKFLOW_OFF or WORKTREE_OFF; workflowOffMarker(cfgDir) — WORKFLOW_OFF only.
const sessionMarkerOff = (cfgDir) => probeMarker(cfgDir, (m, sid) => m.isWorkflowOff(sid) || m.isWorktreeOff(sid));
const workflowOffMarker = (cfgDir) => probeMarker(cfgDir, (m, sid) => m.isWorkflowOff(sid));

module.exports = { fromCfg, git, captureStreams, violationRow, withQuietStderr, sessionMarkerOff, workflowOffMarker };
