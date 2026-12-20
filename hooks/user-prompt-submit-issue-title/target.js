"use strict";
// Which issue refs does this prompt's session carry, and so which kind of name it gets? Never spawns.
// A typed wf-init carries its refs in its arguments (state or not); any later prompt needs the
// begun mark (workflow_init not pending) and takes the refs from the intent's ## Issues.

const { promptInvokesWfInit, wfInitPromptArgs } = require("../lib/step-in-flight-policy");
const { parseWfInitArgs } = require("../lib/parse-closes-issues");
const { hasPmMark, isActivePm, nameOf } = require("../pm-session/schema");

// refsFor(sid, state, prompt) -> Array<{number, repo?}>; empty when the session carries no issue.
// state may be null (a session without workflow state): only a typed wf-init gives refs then.
function refsFor(sid, state, prompt) {
  if (promptInvokesWfInit(prompt)) return parseWfInitArgs(wfInitPromptArgs(prompt));
  const steps = state && state.current && state.current.steps;
  const wfInit = steps && steps.workflow_init;
  if ((wfInit ? wfInit.status : "pending") === "pending") return [];
  const { getClosesIssues } = require("../workflow-state/session-facts");
  return getClosesIssues(sid);
}

// targetFor(sid, state, prompt, rec?) -> {kind: "pm"|"retired"|"work"|"none", name?, level?, refs, objective}. A session
// with the PM mark (#2941) is named by its PM name, level (#3056, cached through rec) and assignment; a retired one (archived
// or an old generation, #3056 p3) by its last own level, under the retired postfix, and its objective alone.
function targetFor(sid, state, prompt, rec) {
  if (hasPmMark(state)) {
    const pm = state.pm;
    const level = pm.archived_at || pm.successor_session_id ? "retired" : require("./level").levelFor(sid, state, rec, Date.now());
    if (level === "retired") return { kind: "retired", name: nameOf(pm), level: require("../pm-session/role").ownLevel(pm), refs: [], objective: pm.objective || null };
    const issues = isActivePm(state) && Array.isArray(pm.issues) ? pm.issues : [];
    return { kind: "pm", name: nameOf(pm), level, refs: issues, objective: pm.objective || null };
  }
  const refs = refsFor(sid, state, prompt);
  const list = Array.isArray(refs) ? refs : [];
  return { kind: list.length > 0 ? "work" : "none", refs: list, objective: null };
}

const refKey = (ref) => `${ref.repo || ""}#${ref.number}`;

module.exports = { refsFor, targetFor, refKey };
