"use strict";
// hooks/lib/plan-link.js
// The one place that turns a plan artifact into its model-facing line: the blob URL plus the
// local path when the plan may be shown by URL, otherwise the local path plus a reason word.
// show-plan-link.js, confirm-checkpoint.js, the Stop guard's plan-link check and bin/plan-link
// share it, so they never disagree on "published". Whether a URL may be shown follows the
// project-host record beside the plan (hooks/lib/plan-sync/project-host.js).
const fs = require("fs");
const path = require("path");
const { toWindowsPath } = require("./branch-diff");
const { PLAN_ARTIFACT_NAMES } = require("../workflow-state/plan-step-table");

const REASONS = Object.freeze({
  NO_ARTIFACT: "no-artifact",
  PLAN_SYNC_OFF: "plan-sync-off",
  NOT_PROVISIONED: "not-provisioned",
  NOT_PUBLISHED: "not-published",
  UNKNOWN_FORGE: "unknown-forge",
  HOST_MISMATCH: "host-mismatch",
  NO_PROJECT_HOST: "no-project-host",
  INVALID_SESSION: "invalid-session",
});

// The command the model runs to look a plan up later. Only this file spells it (CPR-SSOT).
const PLAN_LINK_COMMAND = 'node "$AGENTS_MAIN_ROOT/bin/plan-link" --step <step>';

// A Claude Code session id is a UUID; clarify-intent falls back to YYYYMMDD-HHMMSS without one.
const SESSION_ID_RE = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{8}-\d{6})$/i;

// What each reason means to the model, and what (if anything) changes it.
const REASON_TEXT = Object.freeze({
  [REASONS.NO_ARTIFACT]: "no plan file for this stage yet",
  [REASONS.PLAN_SYNC_OFF]: "plan-sync is not configured (PLAN_SYNC_REMOTE_URL empty), so there is no URL",
  [REASONS.NOT_PROVISIONED]: "plan-sync is not provisioned on this machine; the user can run bin/plan-sync-init",
  [REASONS.NOT_PUBLISHED]: "the current content is not on the plan remote yet",
  [REASONS.UNKNOWN_FORGE]: "the plan remote is on no known forge, so no blob URL can be built",
  [REASONS.HOST_MISMATCH]: "the project's host differs from the plan remote's host, so the plan is not sent",
  [REASONS.NO_PROJECT_HOST]: "the project's host is unknown (no origin or not a git repository), so the plan is not sent",
  [REASONS.INVALID_SESSION]: "the session id is not usable",
});

const REASON_VALUES = Object.values(REASONS);
// Reasons for an environment that can never build a URL: there the local path is the plan's
// link. not-published is absent on purpose — a URL could exist, so the path does not stand in.
const UNPUBLISHABLE_REASONS = Object.freeze([
  REASONS.PLAN_SYNC_OFF, REASONS.NOT_PROVISIONED, REASONS.HOST_MISMATCH, REASONS.NO_PROJECT_HOST, REASONS.UNKNOWN_FORGE,
]);
// Sync-result reasons that carry over to the link unchanged.
const CARRIED_SYNC_REASONS = new Set([REASONS.HOST_MISMATCH, REASONS.NO_PROJECT_HOST, REASONS.UNKNOWN_FORGE]);

// linkFromSyncResult(result) -> {url} | {reason} — maps one syncPlanFile result.
function linkFromSyncResult(result) {
  const r = result && typeof result === "object" ? result : {};
  if (r.status === "pushed" && typeof r.url === "string" && r.url) return { url: r.url };
  if (r.status === "pushed") return { reason: REASONS.UNKNOWN_FORGE };
  if (r.status === "off") return { reason: REASONS.PLAN_SYNC_OFF };
  if (r.status === "not-provisioned") return { reason: REASONS.NOT_PROVISIONED };
  if (r.status === "skipped" && CARRIED_SYNC_REASONS.has(r.reason)) return { reason: r.reason };
  return { reason: REASONS.NOT_PUBLISHED };
}

function isRegularFile(p) {
  try { return fs.lstatSync(p).isFile(); } catch (_) { return false; }
}

function isSessionId(sid) {
  return typeof sid === "string" && SESSION_ID_RE.test(sid);
}

// linkOf(plansDir, absPath) -> {url} | {reason}, for a plan file known to exist.
function linkOf(plansDir, absPath) {
  try {
    const PS = require("./plan-sync");
    const env = PS.resolveRemoteUrl();
    if (!env.value || env.loadFailed) return { reason: REASONS.PLAN_SYNC_OFF };
    const cp = PS.checkProvisioned(plansDir, env.value);
    if (!cp.ok) return { reason: REASONS.NOT_PROVISIONED };
    const state = PS.readProjectHostState(absPath, cp.pushUrl);
    if (state === REASONS.HOST_MISMATCH || state === REASONS.NO_PROJECT_HOST) return { reason: state };
    if (PS.resolveRemoteTarget(cp.pushUrl).type === "unknown") return { reason: REASONS.UNKNOWN_FORGE };
    const url = PS.publishedBlobUrl(plansDir, absPath);
    return url ? { url } : { reason: REASONS.NOT_PUBLISHED };
  } catch (_) {
    return { reason: REASONS.NOT_PUBLISHED };
  }
}

// resolvePlanLink(sid, artifact, {plansDir?, absPath?}) -> {url?, path?, reason?}, keyed by the
// plan artifact name. Read-only and network-free. An existing plan file always yields its absolute path.
function resolvePlanLink(sid, artifact, opts) {
  if (!isSessionId(sid)) return { reason: REASONS.INVALID_SESSION };
  if (!PLAN_ARTIFACT_NAMES.includes(artifact)) return { reason: REASONS.NO_ARTIFACT };
  let plansDir;
  try {
    const o = opts || {};
    plansDir = toWindowsPath(o.plansDir || require("./workflow-plans-dir").getWorkflowPlansDir());
    // Owner-resolved: a downstream session's plan is its upstream's file (#2633).
    const abs = o.absPath ||
      require("../workflow-state/plan-artifact-owner").resolvePlanArtifactOwner(sid, artifact, undefined, { plansDir }).path;
    return linkForFile(abs, { plansDir });
  } catch (_) {
    return { reason: REASONS.NO_ARTIFACT };
  }
}

// linkForFile(absPath, {plansDir?}) -> {url?, path?, reason?} for a plan file the caller already
// holds (the after-write hook), so no session id is needed to name it.
function linkForFile(absPath, opts) {
  let plansDir;
  let abs;
  try {
    const o = opts || {};
    plansDir = toWindowsPath(o.plansDir || require("./workflow-plans-dir").getWorkflowPlansDir());
    abs = path.resolve(toWindowsPath(absPath));
  } catch (_) {
    return { reason: REASONS.NO_ARTIFACT };
  }
  if (!isRegularFile(abs)) return { reason: REASONS.NO_ARTIFACT };
  return { path: abs, ...linkOf(plansDir, abs) };
}

// receiptLinkOf(linkResult) -> {kind:"url"|"path", value} | null — the one place the Stop guard and
// confirm-checkpoint decide which link a presentation receipt binds (#2729). null means the plan
// has no link that may stand for it (not published yet, or no plan file).
function receiptLinkOf(linkResult) {
  const r = linkResult && typeof linkResult === "object" ? linkResult : {};
  if (typeof r.url === "string" && /^https?:\/\//.test(r.url)) return { kind: "url", value: r.url };
  if (typeof r.path === "string" && r.path && UNPUBLISHABLE_REASONS.includes(r.reason)) return { kind: "path", value: r.path };
  return null;
}

// entryLine({stage, url?, path?, reason?}) -> one line, shared by the hooks and the CLI.
// The local path is inline code so it is never a second, mistappable link beside the URL on
// mobile; the URL stays bare so the reply auto-links it.
function entryLine(entry) {
  const e = entry || {};
  const stage = PLAN_ARTIFACT_NAMES.includes(e.stage) ? e.stage : "plan";
  const p = typeof e.path === "string" && e.path ? e.path : "";
  if (typeof e.url === "string" && /^https?:\/\//.test(e.url)) return p ? `${stage}: ${e.url} (\`${p}\`)` : `${stage}: ${e.url}`;
  const reason = REASON_VALUES.includes(e.reason) ? e.reason : REASONS.NOT_PUBLISHED;
  return p ? `${stage}: \`${p}\` (no URL: ${reason})` : `${stage}: (unavailable: ${reason})`;
}

const CONFIRM_DUTY = "End this turn's last text block (the plan presentation turn) with each line above as-is; do not repeat it in later turns. The CONFIRM echo follows when prompted, or after the user's reply, and never carries the line.";
const ON_DUTY = "End this turn's last text block with each line above as-is so the user can open the plan; do not repeat it in later turns. When the stage asks for confirmation, the CONFIRM echo follows when prompted, or after the user's reply.";
const ON_DUTY_ONE = "End this turn's last text block with the line above as-is so the user can open the plan; do not repeat it in later turns.";
const OFF_DUTY = "Show each line above once in this step's summary so the user can open the plan; it need not close the turn, and do not repeat it in later turns.";
const OFF_DUTY_ONE = "Show the line above once in this step's summary; it need not close the turn, and do not repeat it in later turns.";
const PUBLISH_NOTE = "This plan is not published yet: CONFIRM will not pass until it is published and presented with its URL line.";
const INTERIM_DUTY = "This turn is a mid-turn for these plans (review or audit not settled, or already approved): do not write their plan-link lines now; the plan presentation turn comes after `next-step --gate` answers ask / proceed.";
const INTERIM_DUTY_ONE = "This turn is a mid-turn for this plan: do not write its plan-link line now; the plan presentation turn comes after `next-step --gate` answers ask / proceed.";

// A not-ready or approved stage is written in a mid-turn (#2961). An entry without readiness or a
// gate, or with ERROR, carries the ON duty (fail-safe).
const dutyOf = (e) => {
  if (e && (e.readiness === "not-ready" || e.readiness === "approved")) return "INTERIM";
  return e && e.gate === "OFF" ? "OFF" : "ON";
};
const DUTY_ONE = { OFF: OFF_DUTY_ONE, INTERIM: INTERIM_DUTY_ONE, ON: ON_DUTY_ONE };
const DUTY_ALL = { OFF: OFF_DUTY, INTERIM: INTERIM_DUTY, ON: ON_DUTY };

// renderModelContext(entries, {when: "after-write" | "confirm"}) -> additionalContext text.
// after-write: the duty follows each entry's gate and readiness; one shared duty prints once at the end.
function renderModelContext(entries, opts) {
  const list = Array.isArray(entries) ? entries : [];
  const confirm = Boolean(opts && opts.when === "confirm");
  const lines = [confirm ? "[plan-link] The plan being confirmed:" : "[plan-link] Plan artifact written:"];
  const duties = new Set(list.map(dutyOf));
  const mixed = !confirm && duties.size > 1;
  // The reason's meaning rides its own entry line, so each reason word appears once per plan.
  for (const e of list) {
    const line = entryLine(e);
    const hasUrl = e && typeof e.url === "string" && /^https?:\/\//.test(e.url);
    const reason = e && REASON_VALUES.includes(e.reason) ? e.reason : REASONS.NOT_PUBLISHED;
    lines.push(hasUrl ? line : `${line} — ${REASON_TEXT[reason]}`);
    if (mixed) lines.push(DUTY_ONE[dutyOf(e)]);
    if (!confirm && !hasUrl && reason === REASONS.NOT_PUBLISHED && dutyOf(e) === "ON") lines.push(PUBLISH_NOTE);
  }
  if (confirm) lines.push(CONFIRM_DUTY);
  else if (!mixed) lines.push(DUTY_ALL[duties.size === 1 ? [...duties][0] : "ON"]);
  lines.push(`When asked later where a plan is, run ${PLAN_LINK_COMMAND} and write its output as-is; never send the plan with SendUserFile.`);
  return lines.join("\n");
}

// awaitsSentinelOf(sid, step, entry) -> whether the shown plan now waits for its CONFIRM: the step's
// gate is not OFF, its plan is unapproved and its readiness is presentable. entry.gate /
// entry.readiness are reused when the caller already judged them; a throw reads false.
function awaitsSentinelOf(sid, step, entry) {
  try {
    const e = entry || {};
    const gate = e.gate || require("./confirm-gate/plan-gate").planGateState(step);
    if (gate === "OFF") return false;
    const RD = require("./presentation-readiness");
    const readiness = e.readiness || RD.stageReadiness(sid, step, { gate }).state;
    if (!RD.presentable(readiness)) return false;
    return require("../workflow-state/plan-approval-check").checkPlanApproval(sid, step, { gate }).verdict === "unapproved";
  } catch (_) {
    return false;
  }
}

// recordEntries(sid, entries, writer) -> the number of presentation records written (#2935 S4): one
// per entry naming the session's own plan file, with the plan's contentSha hashed here, outside the
// Stop hook, so the record holds the plan as it was when its line was shown. Never throws.
function recordEntries(sid, entries, writer) {
  let n = 0;
  if (!isSessionId(sid)) return n;
  for (const e of Array.isArray(entries) ? entries : []) {
    try {
      if (!e || !PLAN_ARTIFACT_NAMES.includes(e.stage) || typeof e.path !== "string" || !e.path) continue;
      const RC = require("./presentation-receipt");
      if (!RC.samePath(e.path, RC.approvalArtifactPath(sid, e.stage))) continue;
      const contentSha = require("../workflow-state/completion-approval").computeContentSha(e.path);
      if (!contentSha) continue;
      const step = require("../workflow-state/plan-step-table").stepForSuffix(e.stage);
      const rec = require("./presentation-record").writeRecord(sid, e.stage, {
        link: { url: e.url, path: e.path, reason: e.reason }, identity: { contentSha }, writer,
        awaitsSentinel: awaitsSentinelOf(sid, step, e),
      });
      if (rec) n += 1;
    } catch (_) { /* a record not written reads as not presented: CONFIRM asks to present again */ }
  }
  return n;
}

module.exports = {
  REASONS,
  recordEntries,
  awaitsSentinelOf,
  REASON_TEXT,
  UNPUBLISHABLE_REASONS,
  PLAN_LINK_COMMAND,
  INTERIM_DUTY,
  INTERIM_DUTY_ONE,
  SESSION_ID_RE,
  isSessionId,
  linkFromSyncResult,
  resolvePlanLink,
  linkForFile,
  receiptLinkOf,
  entryLine,
  renderModelContext,
};
