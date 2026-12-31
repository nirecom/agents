#!/usr/bin/env node
"use strict";
// /migrate-tracker as directives (#3331). Every call takes --session <sid>.
//   --at start [--input <json {from: "migrate", root, host, no_push, dry_run}>]
//   --at target --result current|other [--input <json {repo, root}>] | board --result create|skip
//   --at created --result complete|failed | field --result delete|keep
// It runs only the checks that read; every step that writes is printed, after the questions it depends on.

const F = require("../../../bin/lib/skill-driver/frame");
const R = require("../../../bin/lib/skill-driver/release");
const T = require("../../../bin/lib/skill-driver/migrate-target");

const { step, run, tool, need, stop } = F;
const SCRIPTS = "skills/migrate-tracker/scripts";
const SETUP = `${SCRIPTS}/run-issue-setup.sh`;
const PROJECT = /^[\w.-]+(?:\/[\w.-]+)+$/;
const NOT_DONE = "Report that the tracker is not recorded as done, and that the next /migrate asks again";

const setupArgs = (s, name) => ["--step", name, "--repo", s.repo, ...(s.root ? ["--root", s.root] : [])];
const setup = (s, name, ...more) => run(tool(SETUP, ...setupArgs(s, name), ...more, { "--dry-run": s.dryRun, "--no-push": name === "record-done" && s.noPush }));

function at(c, phase) {
  const s = c.load();
  need(s.phase === phase, `no answer to ${phase} is awaited; begin again at --at start`);
  return s;
}
const next = (c, s, phase) => c.save({ ...s, phase });

function start(c) {
  const given = c.input === undefined ? {} : c.json("an object with from, root, host, no_push and dry_run");
  const s = { noPush: given.no_push === true, dryRun: given.dry_run === true };
  if (given.from === "migrate") {
    const root = T.checkoutRoot(given.root);
    return plan(c, { ...s, root, repo: R.ownerRepo(root), host: T.hostOf(c, root, given.host) });
  }
  next(c, s, "target");
  return c.ask("migrate-tracker.target-select", {
    question: "Which repository's labels and issue board should be set up?",
    options: ["current: the repository of the current directory", "other: another repository"],
  }, [
    step("On other, ask for OWNER/REPO and the path of its local checkout, or no local checkout; a GitLab GROUP/.../PROJECT needs the checkout."),
    c.then("target", '--result <current|other>; on other add --input <scratchpad file holding {"repo": "...", "root": "..."}>, without root when there is no checkout'),
  ]);
}

function otherTarget(c) {
  const given = c.json("an object with repo and root");
  need(typeof given.repo === "string" && PROJECT.test(given.repo), "repo is not OWNER/REPO");
  if (!given.root) {
    need(given.repo.split("/").length === 2, "a GitLab project path needs the local checkout as root");
    return { repo: given.repo };
  }
  const root = T.checkoutRoot(given.root);
  need(R.ownerRepo(root).toLowerCase() === given.repo.toLowerCase(), "the origin of root is not repo");
  return { repo: given.repo, root };
}

function target(c) {
  const s = at(c, "target");
  if (c.result === "other") Object.assign(s, otherTarget(c));
  else {
    s.root = R.checkout().wt;
    s.repo = R.ownerRepo(s.root);
  }
  return plan(c, { ...s, host: T.hostOf(c, s.root) });
}

function plan(c, s) {
  next(c, s, "end");
  if (s.host === "unknown") {
    return c.answer("done", [step("Tell the user: for self-managed GitLab, set GITLAB_HOSTNAME in the agents .env or the target repository's .env.local, and rerun.")],
      { reason: "the host of the origin is unknown; nothing was set up" });
  }
  T.requireAccess(s.host, s.root);
  if (s.root && !T.migrationNeeded(c, `${SCRIPTS}/needs.js`, s.root)) return finish(c, { ...s, already: true });
  const board = c.cli(SETUP, setupArgs(s, "check-project"));
  if (![0, 1].includes(board.code)) stop(F.whyOf("--step check-project", board));
  if (board.code === 0) return finish(c, s);
  if (s.dryRun) return finish(c, { ...s, absent: true });
  next(c, s, "board");
  return c.ask("migrate-tracker.board-create", {
    question: `${s.repo} has no complete issue board. Create or complete it now?`,
    options: ["create: create the board and link it", "skip: only sync the labels; the board must be linked by hand"],
  }, [c.then("board", "--result <create|skip>")]);
}

// finish(c, s): the steps after the board is settled. Nothing is printed before the retired field is asked about.
function finish(c, s) {
  if (!s.root || s.dryRun) return closing(c, s);
  const r = c.cli(SETUP, setupArgs(s, "delete-deprecated"));
  if (r.code !== 0) stop(F.whyOf("--step delete-deprecated", r));
  const { DEPRECATED_FIELD: field } = F.parseKv(r.out);
  if (field === undefined) return closing(c, s);
  next(c, s, "field");
  return c.ask("migrate-tracker.field-delete", {
    question: `The board of ${s.repo} still has the retired pm field (${field}). Delete it with its values, or keep it?`,
    options: ["delete: the field and its values are lost", "keep: record that it stays"],
  }, [c.then("field", "--result <delete|keep>")]);
}

function closing(c, s, choice) {
  next(c, s, "end");
  const recorded = s.root && !s.already;
  return c.answer("run", [
    !s.already && !s.created && setup(s, "labels"),
    s.absent && setup(s, "ensure-project"),
    s.root && setup(s, "repair"),
    s.root && (choice || s.dryRun) && setup(s, "delete-deprecated", ...(choice ? [choice] : [])),
    recorded && setup(s, "record-done"),
    s.root && step("Show the stderr of the repair either way."),
    recorded && !s.dryRun && step("When a command fails, show its stderr; after a failed record-done, .agents.json changes or a local commit may remain."),
    step(s.dryRun ? "Report the plan lines as what a real run would do." : s.root ? "Report the outcome." : `${NOT_DONE}: there is no local checkout.`),
  ]);
}

function board(c) {
  const s = at(c, "board");
  if (c.result === "skip") {
    next(c, s, "end");
    return c.answer("run", [setup(s, "labels"), step(`${NOT_DONE}; the board must be linked by hand.`)]);
  }
  next(c, s, "created");
  return c.answer("run", [
    step("When a command below fails, show its stderr and pass failed at the last step."),
    setup(s, "labels"), setup(s, "ensure-project"),
    c.then("created", "--result <complete|failed>"),
  ]);
}

function created(c) {
  const s = at(c, "created");
  next(c, s, "end");
  if (c.result === "failed") stop("the labels or the board could not be set up; the tracker is not recorded as done, and the next /migrate asks again");
  if (!s.root) return c.answer("done", [step(`${NOT_DONE}: there is no local checkout.`)]);
  return finish(c, { ...s, created: true });
}

const fieldAnswer = (c) => closing(c, at(c, "field"), c.result === "delete" ? "--apply" : "--keep");

F.runDriver({
  name: "migrate-tracker",
  file: `${SCRIPTS}/migrate-tracker-driver.js`,
  points: {
    start: { input: "text?", run: start },
    target: { results: ["current", "other"], input: "text?", run: target },
    board: { results: ["create", "skip"], run: board },
    created: { results: ["complete", "failed"], run: created },
    field: { results: ["delete", "keep"], run: fieldAnswer },
  },
}, process.argv.slice(2));
