"use strict";
// The two SessionStart lines that come from child processes: NEXT ACTION (bin/workflow/next-step) and RESUME HINT
// (bin/resume-session-detect). A child that fails or times out leaves the default action, or no hint.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const CHILD_CAP_MS = 3000;
const DETECT_BIN = path.join(__dirname, "..", "..", "bin", "resume-session-detect");
const DEFAULT_ACTION = "run /workflow-init to initialize the session state";

// parseNextStep(stdout) -> {ACTION, NEXT_HINT, …} from its KEY='value' / KEY=value lines.
function parseNextStep(stdout) {
  const out = {};
  for (const line of stdout.split("\n")) {
    const m = line.match(/^(\w+)=(?:'([^']*)'|(.*))$/);
    if (m) out[m[1]] = m[2] !== undefined ? m[2] : m[3] || "";
  }
  return out;
}

// repoDir: the worktree of the session, or null to keep the hook's own.
function nextActionLine(sessionId, dl, reserveMs, repoDir) {
  let action = DEFAULT_ACTION;
  try {
    const timeout = dl.sliceMs(CHILD_CAP_MS, reserveMs);
    if (timeout > 0) {
      const r = require("../lib/next-step-spawn").spawnNextStep(["--session", sessionId], { timeout, repoDir });
      if (r && r.status === 0 && r.stdout) {
        const kv = parseNextStep(r.stdout);
        if (kv.ACTION === "done") action = "All steps complete. Run /session-close.";
        else if (kv.NEXT_HINT) action = kv.NEXT_HINT;
      }
    }
  } catch (_) { /* fail-open */ }
  return `NEXT ACTION: ${action}`;
}

function resumeHintLines(dl, reserveMs) {
  try {
    const timeout = dl.sliceMs(CHILD_CAP_MS, reserveMs);
    if (timeout <= 0 || !fs.existsSync(DETECT_BIN)) return [];
    const r = spawnSync(process.execPath, [DETECT_BIN], {
      encoding: "utf8", timeout, stdio: ["ignore", "pipe", "ignore"], windowsHide: true,
    });
    if (r.status !== 0 || !r.stdout) return [];
    const parsed = JSON.parse(r.stdout.trim());
    if (!parsed || !parsed.type || parsed.type === "none") return [];
    return ["", "RESUME HINT: Workflow may be mid-step. Run /resume-session to inspect and resume."];
  } catch (_) {
    return [];
  }
}

module.exports = { nextActionLine, resumeHintLines };
