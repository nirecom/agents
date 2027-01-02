#!/usr/bin/env node
"use strict";
// /worktree-start as directives (#3331). Run it in the target repository.
//   --at fit [--result fits|unfit] (--session <sid> | --headless <label>)
//   --at copy --result complete|partial|failed|confirm|abort --session <sid>
//   --at enter --result unavailable --session <sid>
// Without a session, copy and enter take --headless <label> --input <WORKTREE_PATH>.
// It publishes the worktree-copy payload; everything else it only prints.

const fs = require("node:fs");
const path = require("node:path");
const F = require("../../../bin/lib/skill-driver/frame");
const { publishPayload } = require("../../../bin/lib/skill-driver/worker-payload");
const { partsState } = require("../../../bin/lib/skill-driver/release");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");
const { releasePartsOf, currentPart, totalParts } = require("../../../hooks/workflow-state/release-parts");

const { step, run, cont, tool, q, raw, line, linesOf, parseKv, oneLine, stop, need } = F;
const DERIVE = "skills/worktree-start/scripts/derive-worktree-name.sh";
const WORKER = "worktree-copy";
// The session id bin/worker-dispatch-payload is given when no session hosts the run (skills/_shared/worker-dispatch.md).
const NO_SESSION = "unknown-session";
const FOLD_CASE = process.platform === "win32" || process.platform === "darwin";

const fwd = (p) => toWindowsPath(oneLine(p)).replace(/\\/g, "/").replace(/(.)\/+$/, "$1");
const key = (p) => (FOLD_CASE ? fwd(p).toLowerCase() : fwd(p));
const why = (r) => oneLine(r.err || r.out || "no output");

function git(...args) {
  const r = F.exec("git", args);
  return r.code === 0 ? r.out : stop(`git ${args.join(" ")} failed, so the owner of the worktree cannot be verified: ${why(r)}`);
}

function registered() {
  return git("worktree", "list", "--porcelain").split(/\r?\n\r?\n/).filter((e) => e.trim() !== "").map((entry) => {
    const lines = entry.split(/\r?\n/);
    const of = (name) => lines.find((l) => l === name || l.startsWith(`${name} `));
    return { path: (of("worktree") || "").slice(9), branch: (of("branch") || "").slice(7), held: of("locked") || of("prunable") };
  });
}

function deriveName(c) {
  const { headless } = c.opts;
  const state = c.sid ? partsState(c) : null;
  const args = [...(headless === undefined ? [] : ["--headless", headless]), ...(totalParts(state) > 0 ? ["--part", currentPart(state)] : [])];
  const r = c.cli(DERIVE, args, c.sid ? { env: { CLAUDE_CODE_SESSION_ID: c.sid } } : {});
  const kv = parseKv(r.out);
  if (r.code !== 0 || !kv.WORKTREE_PATH || !kv.TASK_NAME || !kv.BRANCH_TYPE) stop(`the name script gave no usable name (exit ${r.code}): ${why(r)}`);
  return { kv, out: r.out, wt: fwd(kv.WORKTREE_PATH), branch: `${kv.BRANCH_TYPE}/${kv.TASK_NAME}` };
}

// reusable(wt, branch) -> true to reuse, false to create; every collision stops.
function reusable(wt, branch) {
  const all = registered();
  const here = all.find((e) => key(e.path) === key(wt));
  if (!here) {
    const other = all.find((e) => e.branch === `refs/heads/${branch}`);
    if (other) stop(`branch ${branch} is already checked out at ${other.path}, not at ${wt}`);
    if (fs.existsSync(wt)) stop(`${wt} exists but is no registered worktree; it is the leftover of another session, so neither remove nor reuse it`);
    return false;
  }
  if (here.branch !== `refs/heads/${branch}`) stop(`${wt} is registered on ${here.branch || "no branch"}, not on ${branch}`);
  if (here.held) stop(`${wt} belongs to another process or a stale registration: ${here.held}`);
  const dirty = git("-C", wt, "status", "--porcelain");
  if (dirty.trim() !== "") stop(`${wt} holds the uncommitted work of another session; never delete or reset it: ${oneLine(dirty)}`);
  return true;
}

const publish = (c, wt, branch) => publishPayload(c, WORKER,
  ({ plansDir }) => ({ worktree_path: wt, branch, artifact_dir: plansDir, ...(c.sid && { session_id: c.sid }) }), c.sid || NO_SESSION);

const NO_SESSION_ARGS = (wt) => `--headless <the same label> --input ${q(wt)}`;

function fit(c) {
  if (c.result === undefined) {
    return c.answer("judge", [step("Answer unfit only for a trivial change whose isolation cost exceeds the benefit (rules/worktree.md); otherwise, also when nothing shows the change is trivial, answer fits."),
      c.then("fit", c.opts.headless === undefined ? "--result fits|unfit" : "--headless <the same label> --result fits|unfit")]);
  }
  if (c.result === "unfit") stop("the task does not fit a worktree; report why, and work on main directly with ENFORCE_WORKTREE=off in the agents config");
  const name = deriveName(c);
  const reuse = reusable(name.wt, name.branch);
  const dispatch = publish(c, name.wt, name.branch);
  if (c.sid) c.save({ worktreePath: name.wt, branch: name.branch, headless: c.opts.headless !== undefined, asked: false });
  return c.answer("run", [
    linesOf(name.out).map(raw),
    c.sid && cont(tool("bin/workflow/bugfix-signal", "--session", c.sid)),
    !reuse && [cont(tool("bin/worktree-ignore-ensure", "--repo", fwd(git("rev-parse", "--show-toplevel")))),
      run(`git worktree add ${q(name.wt)} -b ${q(name.branch)}`)],
    run(dispatch),
    step(`Report the ${reuse ? "reused" : "new"} worktree path, the branch and the summary of the worker.`),
    c.then("copy", `--result <the status of the worker: complete|partial|failed>${c.sid ? "" : ` ${NO_SESSION_ARGS(name.wt)}`}`),
  ]);
}

// target(c) -> the stored state, or what a run without a session passes in.
function target(c) {
  if (c.sid) {
    const s = c.load();
    need(F.isText(s.worktreePath), "the state of worktree-start names no worktree; begin again at --at fit");
    return s;
  }
  need(F.isText(c.input), "a run without a session needs --input <WORKTREE_PATH>");
  return { worktreePath: fwd(c.input), headless: true, asked: false };
}

// carryOver(c, wt) -> the commands that bring back what the release part before this one set aside.
function carryOver(c, wt) {
  const state = c.sid ? partsState(c) : null;
  if (totalParts(state) === 0) return [];
  return releasePartsOf(state).set_aside.filter((s) => s.part === currentPart(state) - 1 && s.status === "done")
    .sort((a, b) => a.attempt - b.attempt)
    .map((s) => run(`git -C ${q(wt)} cherry-pick --no-commit ${s.commit}`));
}

function enter(c, s, partial) {
  return c.answer("enter", [
    line("WORKTREE_PATH", s.worktreePath),
    partial && line("COPY_WARNING", "partial, some gitignored state was not copied; report what the artifact log of the worker lists"),
    carryOver(c, s.worktreePath),
    cont(tool("bin/codegraph-lifecycle.js", "init", "--path", s.worktreePath)),
    step("Call the EnterWorktree tool with WORKTREE_PATH, never without a path, and follow skills/_shared/worktree-transition.md."),
    c.then("enter", `--result unavailable${c.sid ? "" : ` ${NO_SESSION_ARGS(s.worktreePath)}`}`, "Only when the EnterWorktree tool does not exist, run"),
  ]);
}

function copy(c) {
  const s = target(c);
  if (c.result === "failed") stop("the worktree-copy worker failed; report its error");
  if (c.result === "confirm" || c.result === "abort") {
    need(s.asked, "nobody was asked about the copy result");
    if (c.result === "abort") stop("the user aborted after the copy result");
    return enter(c, s, s.asked === "partial");
  }
  if (!s.headless) {
    const r = c.cli("bin/workflow/next-step", ["--gate", "--session", c.sid]);
    const { GATE_ACTION: gate, REASON: reason } = parseKv(r.out);
    need(r.code === 0 && (gate === "ask" || gate === "proceed"), `next-step --gate gave no answer to follow: ${gate || why(r)} ${reason || ""}`);
    if (gate === "ask") {
      c.save({ ...s, asked: c.result });
      return c.ask(`worktree-start.copy-${c.result}`, {
        question: c.result === "complete" ? `The gitignored state was copied to ${s.worktreePath}. Go on into this worktree?`
          : `Only a part of the gitignored state was copied to ${s.worktreePath}. Go on into this worktree all the same?`,
        options: ["Go on", "Abort"],
      }, [step("Show the copy summary, and the denied files and errors of the artifact log, before asking."),
        c.then("copy", "--result confirm|abort", "Pass the answer")]);
    }
  }
  return enter(c, s, c.result === "partial");
}

function unavailable(c) {
  const s = target(c);
  return c.answer("stop", [line("WORKTREE_PATH", s.worktreePath)], {
    hint: "Tell the user to start a new session inside WORKTREE_PATH; do not work in this session.",
    reason: "the EnterWorktree tool does not exist here",
  });
}

F.runDriver({
  name: "worktree-start",
  file: "skills/worktree-start/scripts/worktree-start-driver.js",
  flags: { "--headless": "headless" },
  check: (o) => (o.session === undefined && !F.isText(o.headless) ? "--session or --headless <label> is missing" : null),
  points: {
    fit: { results: ["fits", "unfit"], optional: true, run: fit },
    copy: { results: ["complete", "partial", "failed", "confirm", "abort"], input: "text?", inputIsPath: true, run: copy },
    enter: { results: ["unavailable"], input: "text?", inputIsPath: true, run: unavailable },
  },
}, process.argv.slice(2));
