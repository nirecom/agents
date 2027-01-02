"use strict";
// Staging check, dispatch and outcome of the commit-push worker (#3331): start -> outcome -> end.
const { step, cont, line, quoted, tool, whyOf, need, isObject } = require("./lib/core");

const UNSTAGED = "bin/check-unstaged-tracked.sh";
const SIBLING = "bin/check-sibling-uncommitted.sh";
const LANDED = {
  pushed: "Report the branch.",
  pr_created: "Take the PR number from the summary; never write the PR URL in the reply.",
  pr_reused: "Take the PR number from the summary; never write the PR URL in the reply.",
  up_to_date: "Nothing to commit or push: report it as success.",
};
const REPORT = "Surface the summary and artifact_path.";
const STOPPED = {
  staging_incomplete: REPORT,
  staging_check_failed: REPORT,
  commit_timeout: `${REPORT} Never assume nothing was committed: report the HEAD and index.lock state the summary gives, and never delete index.lock yourself.`,
  gate_blocked: "Surface the summary verbatim, complete the workflow step it names, and re-run the caller; never retry by another route.",
  push_failed: REPORT,
  conflict: REPORT,
  this_pr_open: "Surface the summary verbatim, and stop without completing the step.",
};
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const field = (text, name) => {
  const m = new RegExp(`^${name}:[ \\t]*(.*)$`, "m").exec(text);
  return m ? m[1].trim().replace(/^"(.*)"$/, "$1") : "";
};

module.exports = { points: {
  start: {
    results: ["push_branch", "merge_to_main"], resultNote: "push_branch for /commit-push, merge_to_main for /merge-to-main",
    input: "json?", inputNote: "JSON {\"wip\": true} under --wip or a WORKFLOW_OFF / WORKTREE_OFF session marker, and only then",
    run(c) {
      need(c.input === undefined || (isObject(c.input) && typeof c.input.wip === "boolean"), "the input must be {\"wip\": true|false}");
      const wip = c.input !== undefined && c.input.wip;
      if (!wip) {
        const r = c.cli(UNSTAGED, []);
        if (r.code === 1) {
          return c.go("start", [...quoted(r.out, "UNSTAGED"),
            step("For each UNSTAGED file: `git add` it, `git stash push -u -- <file>`, or go on as WIP (`git -c workflow.wip=1 commit`) with {\"wip\": true}."),
            step("Stage explicitly each file you intend to commit; exclude the settings.json `model` and `effort` fields.")]);
        }
        if (r.code !== 0) return c.halt("stop", whyOf(UNSTAGED, r));
      }
      const sibling = c.cli(SIBLING, []);
      c.save({ step: c.result });
      return c.go("outcome", [
        line("PLANS_DIR", c.plansDir), ...quoted(`${sibling.out}\n${sibling.err}`, "SIBLING"),
        step("The staged settings.json must not hold a change of its `model` or `effort` field."),
        step("Resolve ENFORCE_WORKTREE, then dispatch the commit-push worker per skills/_shared/worker-dispatch.md."),
        step("Payload keys: commit_message, branch, worktree_path = `git rev-parse --show-toplevel`, session_id, artifact_dir = PLANS_DIR; optional ones: payloadSpec in hooks/lib/worker-dispatch-registry.js."),
        step(wip ? "Set wip_mode: true." : "Leave wip_mode out."),
        step("Pass closes_issues as the hooks/lib/parse-closes-issues.js records verbatim (`{number, repo?}` objects), never as bare numbers. An issue this PR advances but must not close goes in refs_issues instead, as the same records; the worker writes its Refs line, and refuses to commit when commit_message or pr_body_template would close it. Never write the run_tests completion note in pr_body_template, the worker appends it."),
      ]);
    },
  },
  outcome: {
    input: "text", inputNote: "the status: / summary: / artifact_path: lines of the worker",
    run(c) {
      const state = c.load();
      const status = field(c.input, "status");
      const summary = field(c.input, "summary");
      const artifact = field(c.input, "artifact_path");
      const shown = [line("STATUS", status || "(none)"), line("SUMMARY", summary), ...(artifact ? [line("ARTIFACT_PATH", artifact)] : [])];
      const record = (landed, text) => cont(tool("bin/workflow/handoff-append", { "--class": landed ? "E" : "D", "--step": state.step,
        "--key": `commit-push:${landed ? "pushed" : "blocked"}`, "--summary": text, "--pointer": landed ? "state last_pushed_sha" : "-", "--origin": "procedure-point" }));
      const text = `${status || "no status"}: ${summary || "no summary"}`;
      if (own(LANDED, status)) return c.done([...shown, record(true, text), step(LANDED[status])]);
      if (status === "bootstrap_pending") {
        return c.done([...shown, record(false, text), step("There is no remote default branch and nothing was pushed; the caller's own step decides what follows.")]);
      }
      if (status === "branch_mismatch") {
        return c.go("start", [...shown, record(false, text), step("Re-derive `branch` from `git rev-parse --abbrev-ref HEAD` in that worktree; never re-dispatch the same value.")]);
      }
      const tail = status ? [] : quoted(c.input.trimEnd().split(/\r?\n/).slice(-30).join("\n"), "OUTPUT");
      return c.halt("stop", `commit-push ended with ${text}`, [...shown, ...tail, record(false, text),
        step(own(STOPPED, status) ? STOPPED[status] : "Surface the summary and the OUTPUT lines; this outcome is unknown.")]);
    },
  },
} };
