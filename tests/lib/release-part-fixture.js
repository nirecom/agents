"use strict";
// Shared #2581 fixture: sessions whose plan declares release parts. Not a test on its own.
// Events are written here by hand, so a reader is tested without the command that writes them.
// The caller pins WORKFLOW_STATE_DIR and WORKFLOW_PLANS_DIR before the first call.

const fs = require("node:fs");
const path = require("node:path");
const F = require("./worktree-leftover-fixture");

const DECL = { provenance: "declared", origin: "fixture" };
const sha = (c) => String(c).repeat(40);
const io = () => F.io();
const M = {
  parts: "hooks/workflow-state/release-parts.js",
  form: "hooks/workflow-state/release-parts/plan-form.js",
  record: "hooks/workflow-state/release-parts/record.js",
  boundary: "hooks/workflow-state/release-parts/boundary.js",
  fold: "hooks/workflow-state/state-io/release-parts-fold.js",
  cli: "bin/workflow/release-part",
};
// The steps one release part repeats.
const PART_STEPS = () => {
  const all = io().VALID_STEPS;
  return all.slice(all.indexOf("branching_complete"), all.indexOf("cleanup") + 1);
};

const part = (number, name, files, removes_old_side = false) => ({ number, name, files, removes_old_side });
const PARTS = [part(1, "reader", ["a.txt"]), part(2, "writer", ["b.txt"]), part(3, "removal", ["c.txt"], true)];

const declared = (parts = PARTS, main_commit = sha("a")) => ({ kind: "release_parts_declared", parts, main_commit, ...DECL });
const envOf = (n, over = {}) => ({
  PR_NUMBER: String(100 + n), PR_TITLE: `part ${n}`, PR_URL: `https://github.com/example/widget/pull/${100 + n}`, PR_STATE: "MERGED",
  BRANCH: n === 1 ? "feature/fixture" : `feature/fixture-${n}`, WORKTREE_PATH: "", NOTES_BACKUP_PATH: "", MERGE_SHA: sha(n), ...over,
});
const delivered = (n, over = {}) => ({ kind: "release_part_delivered", part: n, env: envOf(n), history_notes: `notes of part ${n}`, ...DECL, ...over });
const ended = (total, close = true, followup = null) => ({ kind: "release_parts_ended", total, close, followup, ...DECL });
const setAside = (n, attempt, status, over = {}) => ({
  kind: "release_part_set_aside", part: n, attempt, status, branch: `feature/fixture-rest-${attempt}`, commit: sha("e"), ...DECL, ...over,
});
const checked = (n, main_commit) => ({ kind: "release_parts_checked", part: n, main_commit, ...DECL });
const sizeChoice = (n, choice = "split") => ({ kind: "release_size_choice", point: "detail", max_lines: 1200, part: n, choice, ...DECL });
const status = (step, value) => ({ kind: "step_status", step, status: value, ...DECL });

const rawEvents = (sid) => io().readRawState(sid).events || [];
const eventsOf = (sid, kind) => rawEvents(sid).filter((e) => e.kind === kind);
const statusOf = (sid, step) => (io().readState(sid).steps[step] || {}).status || "pending";
const append = (sid, ...events) => io().appendEvents(sid, events);
// settle(sid, steps, value): written raw, since a review step completes live only with its glossary record.
function settle(sid, steps, value = "complete") {
  const state = io().readRawState(sid);
  const at = new Date().toISOString();
  for (const s of steps) state.events.push({ ...status(s, value), at, seq: state.events.length + 1 });
  require(F.rel("hooks/workflow-state/state-io/core.js")).writeStateLocked(sid, state);
}
const planFile = (sid, name = "detail") => path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-${name}.md`);
const controlDir = (sid) => require(F.rel("hooks/workflow-state/state-io/control-dir.js")).sessionControlDir(sid, { forWrite: true });
function control(sid, name, value) {
  const file = path.join(controlDir(sid), name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
}

// boundary(sid, reason): what one cycle boundary writes, as one batch.
function boundary(sid, reason = "release-part") {
  const by = { provenance: "declared", origin: "cycle-boundary" };
  const steps = reason === "release-part" ? PART_STEPS() : io().VALID_STEPS;
  append(sid, { kind: "cycle_boundary", closed_cycle: eventsOf(sid, "cycle_boundary").length + 1, reason, ...by },
    ...steps.flatMap((step) => [{ kind: "step_annotations_cleared", step, ...by }, { kind: "step_status", step, status: "pending", ...by }]));
}

// session(sid, {step, cwd, parts}): a session whose current step is `step`, every earlier one complete,
// each plan step with a fixture plan file and its approval; `parts` declares release parts.
function session(sid, { step = "write_tests", cwd, parts, detail } = {}) {
  const A = require(F.rel("hooks/workflow-state/completion-approval"));
  const { rowFor } = require(F.rel("hooks/workflow-state/plan-step-table"));
  const state = io().createInitialState(sid, { cwd: cwd || process.env.WORKFLOW_STATE_DIR, git_branch: "feature/fixture" });
  const stamp = { at: state.created_at, provenance: "observed", origin: "fixture" };
  for (const n of io().VALID_STEPS.slice(0, io().VALID_STEPS.indexOf(step))) {
    if (A.isApprovalGatedStep(n)) {
      fs.writeFileSync(planFile(sid, rowFor(n).suffix), n === "detail" && detail ? detail : `# Fixture ${n}\n`);
      state.events.push({ kind: "plan_approval", step: n, source: "confirm-sentinel", reason: "fixture", artifact_sha256: A.computeArtifactSha(sid, n), artifact_session_id: sid, artifact_hash_status: "recorded", ...stamp });
    }
    state.events.push({ kind: "step_status", step: n, status: "complete", ...stamp });
  }
  state.events.forEach((e, i) => { e.seq = i + 1; });
  io().writeState(sid, state);
  if (parts) append(sid, declared(parts));
  return sid;
}

// release(sid, n): part n is merged, recorded and cleaned up. nextPart(sid, n): its boundary as well.
function release(sid, n, { upTo = "cleanup" } = {}) {
  const steps = PART_STEPS();
  settle(sid, steps.slice(0, steps.indexOf(upTo) + 1));
  append(sid, delivered(n));
}
function nextPart(sid, n) {
  release(sid, n);
  boundary(sid);
}

const ESTIMATE = "- Estimate (min/likely/max): tests 10/20/30, other 40/50/60";
// planText(parts, {steps, estimate}): a detail plan that defines these release parts.
function planText(parts = PARTS, { steps = parts, body = (p) => `Work of ${p.name}.` } = {}) {
  const head = (p) => `### Release part ${p.number}: ${p.name}`;
  return ["# Detail", "", "## Delivery plan", "",
    ...parts.flatMap((p) => [head(p), "", "- Files:", ...p.files.map((f) => `  - ${f}`),
      `- Removes old side: ${p.removes_old_side ? "yes" : "no"}`, ESTIMATE, ""]),
    "## Steps", "", ...steps.flatMap((p) => [head(p), "", `${p.number}. ${body(p)}`, ""])].join("\n");
}

// approveDetail(sid, text): the user approves this text as the detail plan and the step completes.
function approveDetail(sid, text) {
  const A = require(F.rel("hooks/workflow-state/completion-approval"));
  fs.writeFileSync(planFile(sid), text);
  append(sid, { kind: "plan_approval", step: "detail", source: "confirm-sentinel", reason: "fixture", artifact_sha256: A.computeArtifactSha(sid, "detail"),
    artifact_session_id: sid, artifact_hash_status: "recorded", provenance: "observed", origin: "fixture" });
  require("./glossary-check-record").recordGlossaryCheck(sid, "detail", io().readState(sid).cwd);
  append(sid, status("detail", "complete"));
}

// cli(args, opts): bin/workflow/release-part as a child process; a missing command names itself.
function cli(args, opts = {}) {
  if (!fs.existsSync(F.rel(M.cli))) throw new Error(`NOT YET IMPLEMENTED: ${M.cli} does not exist`);
  const r = F.runNode([F.rel(M.cli), ...args], opts);
  r.show = `exit ${r.rc}\n${r.out}${r.err.slice(0, 800)}`;
  return r;
}
const kv = (out, key) => (new RegExp(`^${key}=(.*)$`, "m").exec(out) || [])[1];

module.exports = {
  F, io, M, DECL, PARTS, PART_STEPS, ESTIMATE, sha, part, declared, envOf, delivered, ended, setAside, checked, sizeChoice, status,
  rawEvents, eventsOf, statusOf, append, settle, planFile, controlDir, control, boundary, session, release, nextPart,
  planText, approveDetail, cli, kv,
};
