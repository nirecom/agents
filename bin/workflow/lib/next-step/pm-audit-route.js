"use strict";
// #3144 S2: who reviews a plan stage's pre-confirm audit run. The assigned PM of the issues the session
// closes reviews it instead of the supervisor-audit subagent; the destination is decided before the gate
// arms, so a run never waits on a PM it cannot name. The decision is bin/lib/pm-destination.js (#3118), shared
// with every other PM contact; its candidates are the ones the PM's verdict write is judged against.

const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..", "..", "..");
const W = () => require(path.join(ROOT, "hooks", "lib", "pm-review-writer"));
const PCA = () => require(path.join(ROOT, "hooks", "lib", "pre-confirm-audit"));
const FF = () => require(path.join(ROOT, "bin", "lib", "forge-failure"));
const PD = () => require(path.join(ROOT, "bin", "lib", "pm-destination"));
const { CONVENTIONAL_AUDIT_CHOSEN_NAME } = require(path.join(ROOT, "hooks", "lib", "sentinel-patterns"));
// The gate runs outside the hook budget, so its owner lookup waits longer than the hooks' OWNER_TIMEOUT_MS.
const GATE_OWNER_TIMEOUT_MS = 4000;

// The user's `--audit-route` value of this process (cli.js sets it once, like wait-on-invoke's flags).
let requested;
const setRequestedRoute = (v) => { requested = v === undefined || v === null ? undefined : String(v); };
const requestedRoute = () => requested;

function findingsOf(sid) {
  try {
    const s = require(path.join(ROOT, "hooks", "lib", "supervisor-state-writer")).readState(sid);
    return (s && s.audit && Array.isArray(s.audit.findings)) ? s.audit.findings : [];
  } catch {
    return [];
  }
}

const readDestination = (sid) => PD().resolve(sid, { timeoutMs: GATE_OWNER_TIMEOUT_MS });
// A lookup that left no candidate is shown by its own code, which tells the reader what to do about it.
const askOf = (d) => ({ route: "ask", reason: d.failure || d.reason, pms: d.pms, failure: d.failure });

// routeOf(sid, {runId}) -> {route:"pm", pms} | {route:"subagent"} | {route:"ask", reason, pms, failure}. Never writes.
// A run the user sent to the conventional audit (S2-4) is subagent without an owner lookup.
function routeOf(sid, opts) {
  const runId = opts && opts.runId;
  if (runId && W().isFallbackRun(findingsOf(sid), runId)) return { route: "subagent", fallback: true };
  const d = readDestination(sid);
  if (d.dest === "none") return { route: "subagent" };
  return d.dest === "pm" ? { route: "pm", pms: [d.pm] } : askOf(d);
}

const safe = (s) => String(s == null ? "" : s).replace(/[^A-Za-z0-9_.:-]/g, "");

const FORGE_CLASSES = () => [FF().TIMEOUT, FF().BUDGET_EXHAUSTED, FF().SPAWN_FAILED];
const WAIT_REASONS = ["lookup-failed", "pm-id-missing", "owner-undecidable"];

// askHint(step, reason, pms, failure?) -> the audit-wait hint of the ask route: nothing is armed; the user picks.
// The PM and the audit method are separate questions, so choosing the conventional audit does not lose the PM.
// Only the forge time-out classes carry a next action; any other failure shows its reason code alone.
// leftoverRunId names a run that is still open (leftover-run.js), so the hint does not say that none is armed.
function askHint(step, reason, pms, failure, leftoverRunId) {
  const action = failure && FORGE_CLASSES().includes(failure) ? ` ${FF().nextActionOf(failure)}` : "";
  const cands = pms || [];
  const once = reason === "record-write-failed";
  const valueOf = (p) => (p.id ? `${once ? "pm-once" : "pm"}:${safe(p.id)}` : `pm-session:${safe(p.session_id)}`);
  const choices = cands.map((p) => `the assigned PM ${safe(p.name)} ${safe(p.session_id)} (rerun next-step --gate --audit-route ${valueOf(p)})`);
  const echo = `you run echo "<<${CONVENTIONAL_AUDIT_CHOSEN_NAME}: ${safe(step)} <reason>>>" via Bash and the user approves it in the permission dialog`;
  const parts = [];
  if (cands.length > 0) {
    parts.push(`Ask the user two separate questions on one screen. 1. Which PM is contacted: ${choices.join(", or ")}.`);
    if (once) parts.push("The choice could not be recorded, so it holds for this run only.");
    parts.push("2. Whether this one audit is the conventional supervisor audit instead. If no, rerun the gate on the chosen PM. " +
      "If yes, first pass the same PM to bin/pm-destination with --pm or --pm-session (report a failed write, do not ask again), " +
      `then ${echo}.`);
  } else {
    parts.push(`Ask the user whether this one audit is the conventional supervisor audit; if yes, ${echo}.`);
  }
  if (failure || WAIT_REASONS.includes(reason)) parts.push("Waiting and rerunning next-step --gate later is also a choice.");
  const status = leftoverRunId ? `, and run ${safe(leftoverRunId)} is still open and waits for its verdict.` : ", so no audit is armed yet.";
  const exit = leftoverRunId
    ? ` ${require(path.join(ROOT, "hooks", "lib", "null-freshness", "acceptance")).describeAcceptanceCommand(leftoverRunId)}` : "";
  return `The destination of the plan stage audit is not decided (${safe(reason)})${status}${action} ` +
    `${parts.join(" ")} Do not ask for plan approval and do not emit the completion sentinel yet.${exit}`;
}

// `pm` applies the table without a choice; the other forms name a current candidate, pm-once for this run only.
const REQUEST_RE = /^(?:(pm)|(pm|pm-once):([A-Za-z0-9_.-]+)|pm-session:([A-Za-z0-9_-]+))$/;

// pickRequested(sid, value) -> {pm, once, recorded, pms} | {subagent, pms} | {refused, pms, failure}: the one place
// the gate records the user's choice. once marks a choice no record holds, so the run itself has to carry it.
function pickRequested(sid, value) {
  const m = REQUEST_RE.exec(value);
  if (!m) return { refused: "audit-route-invalid", pms: [], failure: null };
  let explicit = null;
  if (m[3]) explicit = { pm: m[3] };
  else if (m[4]) explicit = { pmSession: m[4] };
  const onceAsked = m[2] === "pm-once";
  const d = PD().resolve(sid, { explicit, once: onceAsked, mayWrite: true, timeoutMs: GATE_OWNER_TIMEOUT_MS });
  const pms = d.pms || [];
  if (d.dest === "none") return { subagent: true, pms };
  if (d.dest === "pm") return { pm: d.pm, once: explicit !== null && (onceAsked || d.row === 1), recorded: d.recorded, pms };
  return { refused: d.failure || d.reason, pms, failure: d.failure };
}

// decideArm(sid, step, ctx, j) -> {route, arm, pm} | {route:"ask", reason, pms, failure} | {released}: the arm
// branch of decideAuditGate. A requested route always arms a new counted run. Without one, an in-flight run is
// reused while its destination is a current candidate, whoever the record names, so a run waiting for its verdict
// is not replaced (S2-2); at the cap nothing is armed and the stage's in-flight run is released (S2-3).
function decideArm(sid, step, ctx, j) {
  const inFlightId = j && j.inFlight ? j.runId : null;
  const arm = (route, opts, pm) => {
    const a = PCA().armStage(sid, step, ctx, opts) || {};
    if (opts && a.reason === "cap-reached") return { released: true };
    return pm ? { route, arm: a, pm } : { route, arm: a };
  };
  const value = requestedRoute();
  if (value !== undefined) {
    const p = pickRequested(sid, value);
    const force = Boolean(inFlightId);
    if (p.subagent) return arm("subagent", { force });
    if (!p.pm) return { route: "ask", reason: p.refused, pms: p.pms, failure: p.failure };
    return arm("pm", { dest: p.pm.session_id, force, once: p.once }, p.pm);
  }
  const findings = findingsOf(sid);
  if (inFlightId && W().isFallbackRun(findings, inFlightId)) return arm("subagent");
  const d = readDestination(sid);
  const dest = inFlightId ? W().destOfRun(findings, inFlightId) : null;
  const current = dest ? d.pms.find((c) => c.session_id === dest) : null;
  if (current) return { route: "pm", arm: { ok: true, audit_run_id: inFlightId, run_id: inFlightId, reused: true }, pm: current };
  if (d.dest === "ask") return askOf(d);
  if (d.dest === "none") return arm("subagent");
  return arm("pm", { dest: d.pm.session_id, force: Boolean(inFlightId) }, d.pm);
}

module.exports = {
  routeOf, decideArm, pickRequested, askHint, setRequestedRoute, requestedRoute, findingsOf, readDestination,
  GATE_OWNER_TIMEOUT_MS,
};
