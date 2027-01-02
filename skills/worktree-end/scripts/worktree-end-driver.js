#!/usr/bin/env node
"use strict";
// /worktree-end as directives (#3331): what comes before the removal. Every call takes --session <sid>.
//   --at start | backup --result <worker status> [--input <JSON {summary}>] | rescue --result done|abort
//   --at remove --result removed|failed | leftover --result removed|refused | orphan --result not-empty | pull --result failed
// No deletion is printed before the backup pass has ended well; the cleanup itself is in worktree-end-driver/cascade.js.

const fs = require("node:fs");
const F = require("../../../bin/lib/skill-driver/frame");
const R = require("../../../bin/lib/skill-driver/release");
const { printedDispatch } = require("../../../bin/lib/skill-driver/worker-payload");
const { isWorkflowOff, isWorktreeOff } = require("../../../hooks/lib/session-markers");
const { totalParts } = require("../../../hooks/workflow-state/release-parts");
const cascade = require("./worktree-end-driver/cascade");

const { step, run, cont, tool, q, need, stop, blocked } = F;
const { SCRIPTS, phaseIs } = cascade;
const UNSTAGED = "bin/check-unstaged-tracked.sh";
const DIR_EXPAND = `${SCRIPTS}/resolve-dir-expand.js`;

function linkedCheckout() {
  const { wt, branch } = R.checkout();
  const main = cascade.worktrees(wt)[0];
  if (cascade.samePath(main, wt)) stop("the current directory is in the main worktree; run this in the linked worktree of the session");
  if (branch === "HEAD") stop("the worktree has no branch checked out");
  return { wt, branch, main };
}

function requireForgeCli(c, wt) {
  const bin = R.forge(c, wt) === "gitlab" ? "glab" : "gh";
  if (F.exec(bin, ["--version"]).code !== 0) stop(`${bin} is not usable; tell the user to install it, then begin again`);
}

// null, or the answer that shows the tracked files with changes nobody staged.
function unstaged(c, wt) {
  if (isWorkflowOff(c.sid) || isWorktreeOff(c.sid)) return null;
  const r = c.cli(UNSTAGED, [wt]);
  if (r.code === 0) return null;
  if (r.code !== 1) stop(F.whyOf(UNSTAGED, r));
  return c.answer("stop", [F.quoted(r.out, "UNSTAGED"),
    step("Show them to the user and offer: git add, git stash push -u, or /enforce-workflow-off.")],
  { reason: "tracked files have changes that are not staged", hint: F.HALT_HINT });
}

// backupPass(c, s, mode) -> the dispatch of one pass; both passes write the same backup directory, one after the other.
const backupPass = (c, s, mode) => [
  printedDispatch(c, "worktree-backup", ({ plansDir }) => ({
    mode, worktree_path: s.wt, branch: s.branch, docker_check: true, dir_expand: s.dirExpand, artifact_dir: plansDir,
  })),
  c.then("backup", "--result <the worker's status>",
    mode === "execute" ? 'With partial or a summary holding "NOT preserved", add --input <JSON file {"summary"}>. Then run' : "Then run"),
];

function start(c) {
  c.save({ phase: "none" });
  const now = R.currentStep(c);
  if (now === "workflow-aborted") stop("the worktree and the branch belong to the session-downstream; tell the user, and clean nothing");
  const abort = now === "workflow-aborted-cleanup";
  if (!abort && now !== "cleanup") stop(`the current step is ${now}, not cleanup; run next-step --session and follow its ACTION`);
  const s = { ...linkedCheckout(), abort, bootstrap: "" };
  requireForgeCli(c, s.wt);
  if (!abort) {
    const dirty = unstaged(c, s.wt);
    if (dirty) return dirty;
    const { state } = R.prState(c);
    if (state !== "MERGED" && state !== "NONE") stop(`the PR state is ${state}, so the delivery is not settled`);
    if (state === "NONE") s.bootstrap = R.git(["rev-parse", "HEAD"], s.wt);
  }
  s.dirExpand = c.cli(DIR_EXPAND, ["--session", c.sid]).out.trim() === "true";
  const release = abort && [run(tool(`${SCRIPTS}/abort-branch.sh`, "--session", c.sid)),
    step("When it fails, it names uncommitted tracked files: stop, and let the user commit or stash them. A warn: line about an issue stops nothing.")];
  const body = [release, backupPass(c, s, "dry_run")];
  c.save({ ...s, phase: "dry_run" });
  return c.answer("run", body);
}

function summaryOf(c) {
  if (c.result !== "partial" && c.input === undefined) return "";
  const { summary } = c.json('JSON {"summary": <the worker\'s summary>}');
  need(F.isText(summary), "summary must be the text of the worker's summary");
  return summary;
}

function backup(c) {
  const s = c.load();
  need(s.phase === "dry_run" || s.phase === "execute", "no backup pass is under way; begin again at --at start");
  if (c.result === "failed") {
    c.save({ phase: "none" });
    stop("the backup failed; nothing is removed");
  }
  if (s.phase === "dry_run") {
    const body = backupPass(c, s, "execute");
    c.save({ ...s, phase: "execute" });
    return c.answer("run", body);
  }
  if (c.result === "dry_run_complete") blocked("the execute pass is under way, and this is the status of the dry run");
  const summary = summaryOf(c);
  if (/NOT preserved/.test(summary)) {
    c.save({ ...s, phase: "rescue" });
    return c.answer("judge", [F.quoted(summary, "SUMMARY"),
      step("Warn the user that the files the backup did not preserve are lost with the worktree, and wait until the user has rescued them by hand."),
      c.then("rescue", "--result done, or --result abort when the user wants to keep the worktree")]);
  }
  return leave(c, s, c.result === "partial" && step("Warn the user that the backup is partial."));
}

function rescue(c) {
  const s = phaseIs(c, ["rescue"], "no rescue is awaited");
  if (c.result === "done") return leave(c, s);
  c.save({ phase: "none" });
  return stop("the user keeps the worktree; nothing is removed");
}

// The worktree notes may name an earlier session than the one that ends here.
function sessionOfNotes(c, wt) {
  let text = "";
  try {
    text = fs.readFileSync(`${wt}/WORKTREE_NOTES.md`, "utf8");
  } catch (e) {
    need(e.code === "ENOENT", `WORKTREE_NOTES.md cannot be read: ${e.message}`);
  }
  return (/^Session-ID:[ \t]*([\w-]+)[ \t]*\r?$/m.exec(text) || [])[1] || c.sid;
}

function capture(c, s, sid) {
  const command = tool(`${SCRIPTS}/capture-env.sh`, s.wt, R.ownerRepo(s.wt), `${s.main}/.worktree-backup/${s.branch}`, sid);
  return [
    run(s.bootstrap ? `BOOTSTRAP_MODE=1 BOOTSTRAP_COMMIT_SHA=${s.bootstrap} ${command}` : command),
    totalParts(R.partsState(c)) > 0 && run(tool("bin/workflow/release-part", "deliver", "--session", c.sid, "--env-session", sid)),
    step("When it fails, stop: without it the removal loses the notes."),
    cont(tool("bin/supervisor-write-alert", "--session-id", sid, "--set-alert-eligible-phase", "post_final_report_window")),
  ];
}

function leave(c, s, notice) {
  const sid = sessionOfNotes(c, s.wt);
  const body = [
    notice,
    step(`Append every outstanding finding to ${s.wt}/WORKTREE_NOTES.md per rules/mid-workflow-findings.md; append nothing after this.`),
    step(`Follow skills/_shared/notes-promotion.md from worktree-notes-triage.js resolve --caller worktree-end --worktree ${q(s.wt)}`
      + ", whatever the notes hold, leaving out History Notes and Changelog Notes; go on in every outcome."),
    !s.abort && capture(c, s, sid),
    run(`cd ${q(s.main)}`),
    step("Call ExitWorktree per skills/_shared/worktree-transition.md; go on when it is unavailable."),
    cont(tool(cascade.MARKER, "create", sid)),
    cont(tool("bin/codegraph-lifecycle.js", "stop", "--path", s.wt)),
    run(`git -C ${q(s.main)} worktree remove ${q(s.wt)}`),
    c.then("remove", "--result removed"),
  ];
  c.save({ ...s, phase: "remove", sid });
  return c.answer("run", body, { hint: `Try the worktree removal once, never forced. When it fails: ${c.then("remove", "--result failed", "run").text}` });
}

F.runDriver({
  name: "worktree-end",
  file: `${SCRIPTS}/worktree-end-driver.js`,
  points: {
    start: { run: start },
    backup: { results: ["dry_run_complete", "copied", "partial", "skipped", "failed"], input: "text?", run: backup },
    rescue: { results: ["done", "abort"], run: rescue },
    ...cascade.points,
  },
}, process.argv.slice(2));
