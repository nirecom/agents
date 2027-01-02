#!/usr/bin/env node
"use strict";
// /merge-to-main as directives (#3331). Every call takes --session <sid>.
//   --at start [--input <JSON {approved_pr}>, needed while the PR is open]
//   --at merge --result failed|base-merged | bootstrap --result <exit code> | outcome --result <commit-push status>
// It only prints the merge, and only for the approved, open PR on the channel where Claude merges.

const F = require("../../../bin/lib/skill-driver/frame");
const R = require("../../../bin/lib/skill-driver/release");
const { findRefsConflict, refToken } = require("../../../bin/worker-dispatch/workers/commit-push/pr/body");
const { issueLinkMode } = require("../../../hooks/workflow-state/release-parts");

const { step, run, cont, tool, need, stop, blocked } = F;
const CHANNEL = "bin/workflow/release-channel";
const PROBE = "bin/probe-remote-bootstrap.sh";
const SCRIPTS = "skills/merge-to-main/scripts";
const DONE = [
  run(tool(R.NEXT_STEP, "--advance", { "--step": "merge_to_main", "--complete": true, "--next": true })),
  step("Follow the ACTION that next-step prints; refused with no-release-evidence, surface it and stop, and never declare it again."),
];
const BOOTSTRAP_STOPS = {
  1: "the bootstrap push failed; surface its stderr",
  2: "the bootstrap push was refused; surface its stderr, then re-run /commit-push",
  3: "the bootstrap push failed; surface its stderr",
  4: "user_verification is not complete; run /get-release-approval",
};

function phaseIs(c, phase, why) {
  const s = c.load();
  need(s.phase === phase, `${why}; begin again at --at start`);
  return s;
}

const deleteHead = ({ wt, number }) => [
  cont(tool(`${SCRIPTS}/delete-remote-head.sh`, wt, number)),
  step("When its REMOTE_HEAD is not deleted, show its WARN; on its exit 2, report it with /supervisor-report. The merge stands either way."),
];

function notify(c) {
  const records = R.mergeRecords(c);
  return records.length > 0 ? [records, step("Send them per skills/_shared/pm-notify.md; a failure does not stop you.")] : [];
}

function approvedNumber(c) {
  const { approved_pr: pr } = c.json('JSON {"approved_pr": <the PR number of the approval reason>}');
  need(/^[1-9]\d*$/.test(String(pr)), "approved_pr must be a PR number");
  return String(pr);
}

function forgeJson(cwd, bin, ...args) {
  const r = F.exec(bin, args, { cwd });
  if (r.code !== 0) stop(`whether the PR closes the issue of this session cannot be read: ${F.whyOf(bin, r)}`);
  return F.parseInput(r.out, `the answer of ${bin}`);
}

// A PR that is not the last release part must leave the issue open: the forge closes it from the text or from a link.
function refuseClosing(c, s, forge) {
  const refs = R.issues(c);
  if (refs.length === 0 || issueLinkMode(R.partsState(c)) !== "refs") return;
  const gitlab = forge === "gitlab";
  const pr = gitlab ? forgeJson(s.wt, "glab", "mr", "view", s.number, "--output", "json")
    : forgeJson(s.wt, "gh", "pr", "view", s.number, "--json", "title,body,closingIssuesReferences");
  const linked = gitlab ? forgeJson(s.wt, "glab", "api", `projects/:id/merge_requests/${s.number}/closes_issues`) : pr.closingIssuesReferences;
  need(Array.isArray(linked), "the forge printed no list of the issues the PR closes");
  const text = [pr.title, pr.body || pr.description, ...linked.map((i) => `Closes ${i.url || i.web_url || `#${i.number || i.iid}`}`)].join("\n");
  const closed = refs.filter((ref) => findRefsConflict({ refs_issues: [ref], pr_body_template: text }, R.ownerRepo(s.wt)));
  if (closed.length > 0) {
    const names = closed.map(refToken).join(", ");
    stop(`PR #${s.number} would close ${names}, which has a release part left. Replace its closing keyword with "Refs ${names}" in the title and the body of the PR, remove the link, then run --at start again`);
  }
}

function start(c) {
  c.save({ phase: "none" });
  const now = R.currentStep(c);
  if (now !== "merge_to_main") stop(`the current step is ${now}, not merge_to_main; run next-step --session and follow its ACTION`);
  const route = R.route(c);
  if (route === "wf-meta") stop("a planning-only session has nothing to merge");
  if (route === "direct") return direct(c);
  const r = c.cli(CHANNEL, ["--session", c.sid]);
  need(r.code === 0, F.whyOf(CHANNEL, r));
  const { CHANNEL: channel } = F.parseKv(r.out);
  need(["user-verified-dialog", "web-merge"].includes(channel), `${CHANNEL} printed no known channel`);
  const pr = R.prState(c);
  if (pr.state === "CLOSED" || pr.state === "UNKNOWN") stop(`the PR state is ${pr.state}`);
  const s = { ...R.checkout(), number: pr.number };
  if (pr.state === "NONE") return bootstrap(c, s);
  need(pr.number, "pr-state named no PR number");
  if (pr.state === "MERGED") return c.answer("run", [deleteHead(s), notify(c), DONE]);
  if (channel === "web-merge") stop("the human merges this PR on the web; run /get-release-approval");
  if (approvedNumber(c) !== pr.number) stop(`the approval names another PR than #${pr.number}; run /get-release-approval again`);
  const forge = R.forge(c, s.wt);
  refuseClosing(c, s, forge);
  c.save({ phase: "merge", ...s });
  const merge = forge === "gitlab" ? "glab mr merge" : "gh pr merge";
  return c.answer("run", [run(`${merge} ${pr.number} --squash`), deleteHead(s), notify(c), DONE], {
    hint: `If the merge itself fails: ${c.then("merge", "--result failed", "run").text}`,
  });
}

function direct(c) {
  c.save({ phase: "direct" });
  return c.answer("run", [
    step("Commit and push per skills/_shared/commit-push-dispatch.md, with merge_to_main as its step."),
    c.then("outcome", "--result <the worker's status>"),
  ]);
}

function bootstrap(c, s) {
  const { out } = c.cli(PROBE, [s.wt]);
  let probe = null;
  try {
    probe = JSON.parse(out);
  } catch {
    probe = null;
  }
  if (!probe || probe.preBootstrap !== true || probe.classification !== "empty-repo") return c.answer("run", DONE);
  const repo = R.ownerRepo(s.wt);
  c.save({ phase: "bootstrap" });
  return c.answer("run", [run(tool(`${SCRIPTS}/bootstrap-complete.sh`, s.wt, s.branch, repo, c.sid)),
    step("When default_branch_set in its JSON is false, warn the user.")],
  { hint: c.then("bootstrap", "--result <its exit code>", "Whatever its exit code, run next").text });
}

// The merge notice answers a merge that failed because the default branch had moved.
function merge(c) {
  const s = phaseIs(c, "merge", "no merge was printed");
  if (c.result === "base-merged") {
    return c.answer("run", [run(tool("bin/workflow/run-tests-merge-notice", "--session", c.sid)),
      step("Relay each NOTICE= line to the user."), c.then("start", "", "Once the branch is pushed and approved, begin again")]);
  }
  const { state } = R.prState(c);
  if (state !== "MERGED") {
    const text = c.then("merge", "--result base-merged", "run").text;
    stop(`the merge failed and the PR is ${state}; surface the error. On a moved base, merge the default branch into the branch, then ${text}`);
  }
  return c.answer("run", [deleteHead(s), notify(c), DONE]);
}

function bootstrapped(c) {
  phaseIs(c, "bootstrap", "no bootstrap push was printed");
  if (c.result !== "0") stop(BOOTSTRAP_STOPS[c.result]);
  return c.answer("run", DONE);
}

function outcome(c) {
  if (c.load().phase !== "direct") blocked("this session has no direct delivery under way; begin again at --at start");
  if (c.result !== "pushed" && c.result !== "up_to_date") stop(`the commit-push worker ended with ${c.result}; merge_to_main stays open`);
  return c.answer("run", DONE);
}

F.runDriver({
  name: "merge-to-main",
  file: `${SCRIPTS}/merge-to-main-driver.js`,
  points: {
    start: { input: "text?", run: start },
    merge: { results: ["failed", "base-merged"], run: merge },
    bootstrap: { results: ["0", "1", "2", "3", "4"], run: bootstrapped },
    outcome: { results: /^[a-z][a-z_]*$/, run: outcome },
  },
}, process.argv.slice(2));
