"use strict";
// What issue-close-finalize-driver.js reads before it decides (#3331): the targets, the worker's state file
// and the proposed parent; and the commands of one worker pass.

const fs = require("node:fs");
const F = require("../../../../bin/lib/skill-driver/frame");
const { printedDispatch } = require("../../../../bin/lib/skill-driver/worker-payload");
const { controlPath } = require("../../../../hooks/workflow-state/state-io/control-dir");
const { SCHEMA_VERSION } = require("../../../../bin/worker-dispatch/workers/issue-close-finalize/state");

const { need, blocked, stop, whyOf } = F;
const PREFLIGHT = "skills/issue-close-finalize/scripts/pre-flight.sh";
const TARGETS = "skills/issue-close-finalize/scripts/from-session-targets.sh";
const ALL_CLOSED = "bin/github-issues/parent-all-closed-check.sh";
const WORKER = "issue-close-finalize";
const PHASES = ["init_done", "awaiting_recursion", "terminal"];

// targets(c, fromSession) -> {owner, list: [{number, repo}], lines: what to relay}
function targets(c, fromSession) {
  const pre = c.cli(PREFLIGHT, []);
  const owner = F.parseKv(pre.out).OWNER_REPO;
  if (pre.code !== 0 || !owner) stop(`the pre-flight failed: ${whyOf(PREFLIGHT, pre)}`);
  if (!fromSession) return { owner, list: [{ number: Number(c.result) }], lines: [] };
  const r = c.cli(TARGETS, ["--session", c.sid, "--owner-repo", owner]);
  if (r.code !== 0) return { owner, list: [], lines: [F.raw(`warn: no target was resolved: ${whyOf(TARGETS, r)}`)] };
  const out = F.linesOf(r.out);
  const list = out.filter((l) => l.startsWith("TARGET ")).map((l) => {
    const m = /^TARGET (?:([^\s#]+\/[^\s#]+))?#([1-9][0-9]*)$/.exec(l);
    need(m, `an unreadable target: ${l}`);
    return { number: Number(m[2]), repo: m[1] };
  });
  return { owner, list, lines: out.filter((l) => l.startsWith("GUIDANCE ")).map(F.raw) };
}

// passes(c, s, target, phase, decision) -> the commands of one pass; the keys are those the worker requires.
// The worker refuses a script_checkout_root that differs from its own anchors.scriptCheckoutRoot.
function passes(c, s, { number, repo }, phase, decision) {
  return printedDispatch(c, WORKER, ({ plansDir, targetMainRoot }) => ({
    phase,
    ...(phase === "initial" ? { issue_number: number, target_main_root: targetMainRoot, ...(repo ? { issue_repo: repo } : {}) } : {}),
    ...(decision ? { g5_decision: decision } : {}),
    root_issue_number: number,
    owner_repo: s.owner,
    session_id: c.sid,
    script_checkout_root: F.ROOT.replace(/\\/g, "/"),
    artifact_dir: plansDir,
  }));
}

function readState(sid, number) {
  const name = `finalize-state-${number}.json`;
  let state;
  try {
    state = JSON.parse(fs.readFileSync(controlPath(sid, name), "utf8"));
  } catch (e) {
    blocked(`${name} cannot be read: ${e.code || e.message}`);
  }
  const wrong = !F.isObject(state) ? "it is not an object"
    : state.schema_version !== SCHEMA_VERSION ? `schema_version is not ${SCHEMA_VERSION}`
      : state.root_issue_number !== number ? "it belongs to another issue"
        : !PHASES.includes(state.phase) ? "its phase is unknown"
          : !Array.isArray(state.g5_history) && !(state.g5_history === undefined && state.triage_action === "meta_pending_subs") ? "g5_history is not a list" : null;
  need(!wrong, `${name} cannot be used: ${wrong}`);
  return state;
}

function lastProposal(state, number) {
  const last = state.g5_history[state.g5_history.length - 1];
  need(F.isObject(last), `the state of #${number} holds no proposal`);
  need(last.proposal_status !== "ok" || (Number.isInteger(last.proposal_parent) && last.proposal_parent > 0), `the state of #${number} names no parent`);
  return last;
}

function viewParent(c, s, parent) {
  const r = F.exec("gh", ["issue", "view", parent, "--repo", s.owner, "--json", "title,body,labels"]);
  need(r.code === 0, whyOf("gh issue view", r));
  const seen = F.parseInput(r.out, `the answer for parent #${parent}`);
  need(F.isObject(seen) && Array.isArray(seen.labels), `the answer for parent #${parent} has no labels`);
  return seen;
}

// A `meta` parent is accepted without a question only when every sub-issue is closed.
const mayAcceptUnasked = (c, s, parent, seen) => seen.labels.some((l) => F.isObject(l) && l.name === "meta")
  && c.cli(ALL_CLOSED, [s.owner, parent]).code === 0;

module.exports = { targets, passes, readState, lastProposal, viewParent, mayAcceptUnasked };
