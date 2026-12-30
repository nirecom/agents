"use strict";
// hooks/workflow-state/plan-impact/record.js — the plan_confirmed and plan_impact_verdict events
// (#2929): their schema, the group key, and the one writer of a verdict.
// fold.js is loaded inside recordVerdict only, so the key and a user none survive a broken fold.

const crypto = require("crypto");
const { PLAN_STEP_TABLE } = require("../plan-step-table");

const PLAN_STEPS = Object.freeze(Object.keys(PLAN_STEP_TABLE));
const RETURN_STEPS = Object.freeze(["outline", "detail", "write_tests", "write_code"]);
const SHA_RE = /^[0-9a-f]{64}$/;
const KEY_RE = /^[0-9a-f]{8}$/;
const isText = (v) => typeof v === "string" && v.trim().length > 0;
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);

function verdictError(event) {
  if (!KEY_RE.test(String(event.key))) return "event.key must be 8 lowercase hex digits";
  const v = event.versions;
  if (!isObj(v) || !PLAN_STEPS.every((s) => v[s] === null || SHA_RE.test(String(v[s])))) {
    return "event.versions must map each plan step to a sha256 or null";
  }
  if (!["agent", "user"].includes(event.by)) return "event.by must be agent or user";
  if (!isText(event.reason)) return "event.reason must be a non-empty string";
  if (!Array.isArray(event.fixes)) return "event.fixes must be an array";
  if (event.result === "none") {
    return event.return_step === null && event.fixes.length === 0 ? null : "event.return_step and event.fixes must be empty when event.result is none";
  }
  if (event.result !== "return") return "event.result must be none or return";
  if (!RETURN_STEPS.includes(event.return_step)) return "event.return_step is outside the return steps";
  const ok = event.fixes.length > 0 && event.fixes.every((f) => isObj(f) && RETURN_STEPS.includes(f.step) && isText(f.path) && isText(f.what));
  return ok ? null : "event.fixes must hold one or more {step, path, what} for a return";
}

// eventError(event) -> the schema error of a #2929 event, or null. Names fields, never values.
function eventError(event) {
  if (event.kind === "plan_confirmed") {
    if (!PLAN_STEPS.includes(event.step)) return "event.step must be a plan step (kind=plan_confirmed)";
    return SHA_RE.test(String(event.artifact_sha256)) ? null : "event.artifact_sha256 must be a sha256";
  }
  return event.kind === "plan_impact_verdict" ? verdictError(event) : null;
}

// lastConfirmed(events) -> { <plan step>: its last plan_confirmed event, or null }.
function lastConfirmed(events) {
  const out = Object.fromEntries(PLAN_STEPS.map((s) => [s, null]));
  for (const e of events || []) if (e && e.kind === "plan_confirmed" && e.step in out) out[e.step] = e;
  return out;
}

// planImpactKey(events) -> 8 hex digits naming the current confirmed versions. The seq makes a
// confirmation of put-back content a new key.
function planImpactKey(events) {
  const last = Object.values(lastConfirmed(events));
  const seq = Math.max(0, ...last.map((e) => (e ? e.seq : 0)));
  const text = last.map((e) => (e ? e.artifact_sha256 : "-")).concat(seq).join("|");
  return crypto.createHash("sha256").update(text).digest("hex").slice(0, 8);
}

function lastVerdict(events) {
  return (events || []).filter((e) => e && e.kind === "plan_impact_verdict").pop() || null;
}

// The user's way out of any state whose judgment cannot run; no single quote, NEXT_HINT is wrapped in them.
const userNoneSentinel = (key) => `echo "<<WORKFLOW_PLAN_IMPACT_USER_VERDICT: result=none key=${key} reason={why nothing needs a fix}>>"`;

class PlanImpactRefusal extends Error {}

function stateRefusal(events, by, result) {
  let group;
  try {
    group = require("./fold").foldPlanImpact(events);
  } catch (e) {
    if (by === "user" && result === "none") return null;
    return `the plan-impact state cannot be read (${e.message})`;
  }
  if (group.state === "due") return null;
  if (by === "user" && group.state !== "idle") return null;
  return group.state === "idle" ? "no plan change awaits a verdict" : "the verdict for this plan change is already recorded";
}

// recordVerdict(sid, { key, by, result, return_step, reason, fixes }) -> { ok, message }.
// Everything is checked under the state lock against the plan files as they are now.
function recordVerdict(sid, v) {
  const { appendEvents } = require("../state-io");
  const { changedPlans, statusOf } = require("./version-check");
  const refuse = (why) => { throw new PlanImpactRefusal(why); };
  try {
    appendEvents(sid, (events, state) => {
      const key = planImpactKey(events);
      if (v.key !== key) refuse(`key ${v.key} is not the current key ${key}: a plan was confirmed again; judge the current version`);
      const changed = changedPlans(sid, state);
      if (changed.length > 0) refuse(`the current content of ${changed.join(", ")} is not its confirmed version; complete that plan step again first`);
      const why = stateRefusal(events, v.by, v.result);
      if (why) refuse(why);
      if (v.result === "return" && statusOf(state, v.return_step) === "skipped") refuse(`return_step ${v.return_step} is skipped in this session`);
      const last = lastConfirmed(events);
      const versions = Object.fromEntries(PLAN_STEPS.map((s) => [s, last[s] && statusOf(state, s) !== "skipped" ? last[s].artifact_sha256 : null]));
      return {
        kind: "plan_impact_verdict", key, versions, by: v.by, result: v.result, return_step: v.return_step || null,
        reason: v.reason, fixes: v.fixes || [], provenance: "declared", origin: v.by === "user" ? "plan-impact-handler" : "plan-impact-cli",
      };
    });
    return { ok: true, message: "" };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}

module.exports = {
  PLAN_STEPS, RETURN_STEPS, KEY_RE, eventError, lastConfirmed, planImpactKey, lastVerdict, userNoneSentinel, recordVerdict,
};
