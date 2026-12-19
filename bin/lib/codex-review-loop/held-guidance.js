"use strict";
// bin/lib/codex-review-loop/held-guidance.js — what a step held at the reentry limit shows the user
// (#3267 S10): the exits that apply now as ready echo lines, the concerns open at the last review (the
// step's own ledgers), what changed after the last review, a one-line warning, and the reentry note
// recorded after the anchor. refuseHeld (review-rounds-store.js) and next-step's held hint share it.
// heldGuidance({sid, step, repo}) -> string (lines joined by \n). repo defaults to process.cwd().

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const HOOKS = path.resolve(__dirname, "..", "..", "..", "hooks");
const hook = (...p) => require(path.join(HOOKS, ...p));
const OPEN_STATES = Object.freeze(["open", "reopened"]);
const PLAN_STEPS = Object.freeze(["outline", "detail"]);

function gitLine(repo, args) {
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", timeout: 5000, windowsHide: true });
  return r.error || r.status !== 0 ? null : String(r.stdout || "").trim();
}

// lastRecordRow(sid, step) -> the last round row of the step's record formats, or null.
function lastRecordRow(sid, step) {
  const { rowsFor } = hook("workflow-state", "reentry");
  let last = null;
  for (const rows of Object.values(rowsFor(sid, step))) {
    for (const r of rows || []) {
      if (r && Number.isInteger(r.round) && (!last || String(r.at || "") >= String(last.at || ""))) last = r;
    }
  }
  return last;
}

// openConcerns(sid, step) -> "<id> <SEV> <text>" of the open / reopened rows of the step's ledgers.
function openConcerns(sid, step) {
  const { recordFormatsOf } = hook("workflow-state", "reentry");
  const { canonicalFormat } = hook("workflow-mark", "high-reject-handler");
  const { controlPath } = hook("workflow-state", "state-io", "control-dir");
  const out = [];
  for (const fmt of [...new Set(recordFormatsOf(step).map(canonicalFormat))]) {
    let text;
    try { text = fs.readFileSync(controlPath(sid, `${fmt}-concern-ledger.txt`), "utf8"); } catch { continue; }
    for (const line of text.split(/\r?\n/)) {
      if (!line || line.startsWith("#")) continue;
      const f = line.split("|");
      if (f.length >= 11 && OPEN_STATES.includes(f[2])) out.push(`${f[0]} ${f[1]} ${f.slice(10).join("|")}`);
    }
  }
  return out;
}

// stagedTests(repo) -> {path: blob oid} of the staged review-scope tests, or null when git cannot tell.
// The detail-plan element of the review manifest is left out: only the test files are listed here.
function stagedTests(repo) {
  const { isReviewScopePath } = hook("workflow-gate", "review-tests-evidence");
  const staged = gitLine(repo, ["diff", "--cached", "--name-only", "--diff-filter=d", "-z"]);
  const index = gitLine(repo, ["ls-files", "-s", "-z"]);
  if (staged === null || index === null) return null;
  const oid = new Map();
  for (const row of index.split("\0")) {
    const m = /^\d+ ([0-9a-f]+) 0\t(.+)$/.exec(row);
    if (m) oid.set(m[2], m[1]);
  }
  const out = {};
  for (const p of staged.split("\0").filter((x) => x && isReviewScopePath(x))) out[p] = oid.get(p) || "";
  return out;
}

function testChanges(view, repo) {
  const { latestRecordedManifest, changeSet, inScope } = hook("workflow-gate", "review-scope-delta");
  const recorded = latestRecordedManifest(view.events || []);
  const current = stagedTests(repo);
  if (!recorded || !current) return ["Changes after the last review: unknown — not listed (no recorded test manifest or no readable index)."];
  const d = changeSet(inScope(recorded.files), inScope(current));
  const all = [...d.added, ...d.modified, ...d.deleted].sort();
  if (!all.length) return ["Changes after the last review: none (test files unchanged)."];
  return ["Test files changed after the last review:", ...all.map((p) => `  ${p}`)];
}

function planChanges(sid, step, repo, row) {
  const { getWorkflowPlansDir } = hook("lib", "workflow-plans-dir");
  const plan = path.join(getWorkflowPlansDir(), `${sid}-${step}.md`);
  const hash = fs.existsSync(plan) ? gitLine(repo, ["hash-object", plan.replace(/\\/g, "/")]) : null;
  if (!row || !row.fingerprint || !hash) return [`The ${step} draft after the last review: unknown — not listed.`];
  return [hash === row.fingerprint ? `The ${step} draft: unchanged since the last review.`
    : `The ${step} draft: changed after the last review.`];
}

function securityChanges(repo, row) {
  const { changedSince } = hook("workflow-state", "reentry");
  const high = row && Number.isInteger(row.open_high) ? String(row.open_high) : "unknown";
  const lines = [`Open HIGH at the last review: ${high}.`];
  const files = row && row.head ? changedSince(repo, row.head) : null;
  if (files === null) {
    lines.push("Changes after the last review: not listed (the last review row records no readable head).");
  } else if (!files.length) {
    lines.push("Changes after the last review: none.");
  } else {
    lines.push("Files changed after the last review:", ...files.map((p) => `  ${p}`));
  }
  return lines;
}

function noteLines(view, step, sid) {
  const { anchorOf } = hook("workflow-state", "reentry");
  const a = anchorOf(view.events || [], step);
  const from = a ? Number(a.seq) || 0 : -Infinity;
  const notes = (view.events || []).filter((e) => e && e.kind === "reentry_note" && e.step === step && (Number(e.seq) || 0) > from);
  if (!notes.length) {
    const { reentryNoteCommand } = require(path.join(__dirname, "..", "..", "workflow", "lib", "next-step", "reentry-note-prompt"));
    return [`Reentry note: not recorded — ${reentryNoteCommand(sid, step)}`];
  }
  return notes.map((n) => `Reentry note: cause: ${n.cause}; searched: ${n.searched}`);
}

// oneLine(lines) -> the guidance as one line without quote characters, for a writer that wraps it in quotes.
function oneLine(text) {
  return text.split("\n").map((l) => l.trim()).filter(Boolean).join(" / ")
    .replace(/echo "([^"]*)"/g, "the double-quoted echo of $1").replace(/["'`]/g, "");
}

// heldGuidance({sid, step, repo, view, oneLine}) — view: the state already read (else read from sid).
function heldGuidance(o) {
  const text = guidanceLines(o);
  return o && o.oneLine ? oneLine(text) : text;
}

function guidanceLines({ sid: sidIn, step, repo, view: given }) {
  const { readState } = hook("workflow-state", "state-io");
  const { countSinceAnchor, REENTRY_LIMIT } = hook("workflow-state", "reentry");
  const { availableExits, exitsText } = hook("workflow-state", "reentry", "available-exits");
  const dir = repo || process.cwd();
  let view = given || null;
  if (!view) {
    try { view = readState(sidIn); } catch { view = null; }
  }
  if (!view) return `${step}: the workflow state cannot be read, so no held guidance is available.`;
  const sid = sidIn || view.session_id || null;
  if (!sid) {
    const { acceptSentinelForm } = hook("workflow-state", "reentry");
    return `${step} is held at the reentry limit.\n${exitsText([acceptSentinelForm("reentry-approval", step, { overLimit: true })])}`;
  }
  const row = lastRecordRow(sid, step);
  const lines = [
    `${step} is held at the reentry limit (${countSinceAnchor(view.events || [], step)} reentries since its anchor; limit ${REENTRY_LIMIT}).`,
    exitsText(availableExits({ sid, step, view, repo: dir, head: gitLine(dir, ["rev-parse", "--verify", "--quiet", "HEAD"]) })),
  ];
  const open = openConcerns(sid, step);
  lines.push(open.length ? "Concerns open at the last review:" : "Concerns open at the last review: none in the ledger.");
  lines.push(...open.map((c) => `  ${c}`));
  if (step === "review_tests") lines.push(...testChanges(view, dir));
  else if (PLAN_STEPS.includes(step)) lines.push(...planChanges(sid, step, dir, row));
  else if (step === "review_security") lines.push(...securityChanges(dir, row));
  lines.push("Warning: accepting lets changes that have not been reviewed through as well.");
  lines.push(...noteLines(view, step, sid));
  return lines.join("\n");
}

module.exports = { heldGuidance };
