"use strict";
// hooks/workflow-state/reentry/available-exits.js — the accept sentinels (exits) that apply to a step now
// (#3267 S7 / S10). The PreToolUse guard names them when it refuses one, and the held guidance offers
// them; both read judge() through judgeExit so the guard, the guidance and the handlers agree.

const { ASK_PROTECTED } = require("../../lib/sentinel-patterns/ask-protected");
const { judge } = require("./exit-applicability");
const { isReentryHeld } = require("./count");
const { rowsFor } = require("./round-record");
const { acceptSentinelForm, REASON_RULE } = require("./accept-gate");

// The exits whose sentinel name carries no step: the step each one settles.
const FIXED_STEP = Object.freeze({
  "run-tests-unrunnable": "run_tests",
  "run-tests-baseline-unobserved": "run_tests",
  "review-tests-warnings": "review_tests",
});
const EXITS = Object.freeze(ASK_PROTECTED.filter((e) => e.acceptKind));

// exitOfName(name) -> {kind, step} for an accept sentinel name (WORKFLOW_ stripped), or null.
function exitOfName(name) {
  for (const e of EXITS) {
    if (e.prefix && name.startsWith(e.name) && name.length > e.name.length) {
      return { kind: e.acceptKind, step: name.slice(e.name.length) };
    }
    if (!e.prefix && name === e.name) return { kind: e.acceptKind, step: FIXED_STEP[e.acceptKind] || null };
  }
  return null;
}

const UNDETERMINABLE = Object.freeze({ applicable: false, reason: "undeterminable", formats: [], residual: false });
// The review_tests verdicts whose handler branch records the accepted review-scope manifest.
const NEEDS_MANIFEST = Object.freeze(["reopened", "in-progress-recovery", "reset-residual", "extra-delta-residual", "dropped-pending"]);

// The manifest error that is not about the repo: a missing approved detail plan, which the handler
// itself reports when it records the manifest. It is checked before git, so the repo is probed apart.
const PLAN_SIDE_ERROR = "detail-unreadable";

const isWorkTree = (dir) => {
  const r = require("child_process").spawnSync("git", ["-C", dir, "rev-parse", "--is-inside-work-tree"],
    { encoding: "utf8", timeout: 5000, windowsHide: true });
  return r.status === 0 && String(r.stdout).trim() === "true";
};

// manifestComputable(sid, repo) — whether the handler could resolve a repo and read its staged scope.
function manifestComputable(sid, repo) {
  try {
    const reopen = require("../review-tests-reopen");
    const m = reopen.computeAcceptedManifest(sid, repo);
    if (m.ok === true) return true;
    if (m.error !== PLAN_SIDE_ERROR) return false;
    const dir = reopen.resolveReopenRepoDir(sid, repo);
    return Boolean(dir) && isWorkTree(dir);
  } catch {
    return false;
  }
}

// judgeExit({sid, step, kind, overLimit, view, head, repo}) -> judge()'s verdict; a missing state, or a
// review_tests branch whose manifest cannot be computed from repo (else the process cwd), is undeterminable.
function judgeExit(o) {
  if (!o.view) return UNDETERMINABLE;
  const events = o.view.events || [];
  const needsRows = o.kind === "review-residual" || o.kind === "review-tests-warnings";
  const rows = needsRows ? rowsFor(o.sid, o.kind === "review-tests-warnings" ? "review_tests" : o.step) : {};
  const v = judge({ step: o.step, kind: o.kind, view: o.view, events, rows, probe: { head: o.head || null },
    overLimit: o.overLimit === true, sid: o.sid });
  if (v.applicable && o.kind === "review-tests-warnings" && NEEDS_MANIFEST.includes(v.reason) &&
      !manifestComputable(o.sid, o.repo || process.cwd())) return UNDETERMINABLE;
  return v;
}

// availableExits({sid, step, view, head, repo}) -> the echo lines of the exits that apply to step now, with the
// over-limit marker when the step is held.
function availableExits(o) {
  if (!o.view) return [];
  const held = isReentryHeld(o.view.events || [], o.step);
  const out = [];
  for (const e of EXITS) {
    const fixed = FIXED_STEP[e.acceptKind];
    if (fixed && fixed !== o.step) continue;
    const v = judgeExit(Object.assign({}, o, { kind: e.acceptKind, overLimit: held }));
    if (v.applicable) out.push(acceptSentinelForm(e.acceptKind, o.step, { overLimit: held }));
  }
  return out;
}

// exitsText(lines) -> the exits as lines for a message, or the one line that says none applies.
function exitsText(lines) {
  if (!lines.length) return "No accept sentinel applies to this step now.";
  return ["Exits that apply now (standalone Bash call each; the user approves it in the ask dialog):",
    ...lines.map((l) => `  ${l}`), `  ${REASON_RULE}`].join("\n");
}

module.exports = { exitOfName, judgeExit, availableExits, exitsText };
