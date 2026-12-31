#!/usr/bin/env node
"use strict";
// /issue-reconcile as directives (#3331). Every call takes --session <sid>; the current directory is the target repository.
//   --at start | scan --input <file: the worker's output> | item --result append|skip|stop
//   --at item --result batch --input <WORKTREE_PATH> | appended
// It reads the scan and keeps the answers; the dispatch, the appends and the sentinels it only prints.

const fs = require("node:fs");
const path = require("node:path");
const F = require("../../../bin/lib/skill-driver/frame");
const R = require("../../../bin/lib/skill-driver/release");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");

const { step, run, line, tool, q, need, stop, blocked } = F;
const SCRIPTS = "skills/issue-reconcile/scripts";
const WORKER = "issue-reconcile";
// The default and the maximum of `limit` in hooks/lib/worker-dispatch-registry.js.
const LIMIT = 1000;
const LIMIT_MAX = 10000;
const BATCH_FROM = 6;
const SENTINEL = "<!-- issue-close-sentinel: appended -->";

const slashed = (p) => p.replace(/\\/g, "/");
const mark = (s, n) => run(`gh issue comment ${n} --repo ${s.repo} --body ${q(SENTINEL)}`);
const stamp = (s) => step(`Optionally record the reconcile time in ${s.commonDir}/info/issue-reconcile.last.`);
const report = (s) => step(`Report the counts scanned (${s.summary}), appended and skipped (${s.skipped}), and the path to any warnings.`);

function launch(c, s, why) {
  c.save(s);
  return c.answer("launch-worker", [
    line("OWNER_REPO", s.repo), line("HISTORY_MD_PATH", `${s.wt}/docs/history.md`), line("HISTORY_DIR_PATH", `${s.wt}/docs/history`),
    line("ARTIFACT_DIR", c.plansDir), s.limit !== LIMIT && line("LIMIT", s.limit),
    step(`Dispatch the ${WORKER} worker per skills/_shared/worker-dispatch.md with those fields, in lower case, as its payload${s.seq > 1 ? `; "seq" is ${s.seq}` : ""}.`),
    c.then("scan", "--input <that file>", "Write what it printed to a scratchpad file, then run"),
  ], { reason: why });
}

function start(c) {
  const { wt } = R.checkout();
  const commonDir = slashed(path.resolve(wt, R.git(["rev-parse", "--git-common-dir"], wt)));
  const gh = F.exec("gh", ["repo", "view", "--json", "owner,name", "--jq", '.owner.login + "/" + .name'], { cwd: wt });
  const repo = gh.out.trim();
  if (gh.code !== 0 || !/^[\w.-]+\/[\w.-]+$/.test(repo)) stop(F.whyOf("gh repo view", gh));
  return launch(c, { phase: "scan", repo, wt: slashed(wt), commonDir, limit: LIMIT, seq: 1 });
}

function readFile(file, what) {
  try {
    return fs.readFileSync(toWindowsPath(file), "utf8");
  } catch (e) {
    return blocked(`${what} cannot be read: ${e.code || e.message}`);
  }
}

function pending(file) {
  const records = F.linesOf(readFile(file, "the artifact of the worker")).map((l) => F.parseInput(l, "a line of the artifact"));
  need(records.every((r) => F.isObject(r) && Number.isInteger(r.number) && r.number > 0), "the artifact holds a line that names no issue");
  return records.filter((r) => r.classification === "needs-reconcile").map((r) => ({ number: r.number, title: F.oneLine(r.title) }));
}

function scan(c) {
  const s = c.load();
  need(s.phase === "scan", "no scan is awaited; begin again at --at start");
  const field = (name) => ((new RegExp(`^${name}:[ \\t]*(.+)$`, "m").exec(c.input) || [])[1] || "").trim();
  const status = field("status");
  const summary = field("summary");
  if (status === "failed") stop(`the scan failed: ${summary || "no summary"}`);
  need(status === "complete" && field("artifact_path"), "the output of the worker holds no complete status with an artifact_path");
  if (/--limit \d+ reached/.test(summary)) {
    if (s.limit >= LIMIT_MAX) stop(`the scan reached the highest limit (${LIMIT_MAX}); never act on a partial result`);
    return launch(c, { ...s, limit: Math.min(s.limit * 2, LIMIT_MAX), seq: s.seq + 1 }, "the scan reached its limit; its result is partial and unused");
  }
  const next = { ...s, phase: "items", summary, issues: pending(field("artifact_path")), at: 0, approved: [], skipped: 0 };
  return next.issues.length === 0 ? end(c, next, "no issue needs a reconcile") : show(c, next);
}

function end(c, s, reason) {
  c.save({ ...s, phase: "end" });
  return c.answer("done", [stamp(s), report(s)], { reason });
}

function show(c, s) {
  c.save(s);
  const { number, title } = s.issues[s.at];
  const left = s.issues.length - s.at;
  return c.answer("judge", [
    line("ISSUE", number), line("TITLE", title), line("LEFT", left),
    step(`Read the issue: gh issue view ${number} --repo ${s.repo} --json title,body,closedAt,comments`),
    step("Show the user its number, title and closedAt, sentinel-only or unappended, and the Background/Changes (or Cause/Fix) the entry would carry."),
    step("Ask whether to append, skip or stop."),
    s.at === 0 && left >= BATCH_FROM && step("Offer one batch for all issues not skipped as well; it needs a linked worktree, created per rules/worktree.md."),
    c.then("item", "--result <append|skip|stop>, or --result batch --input <WORKTREE_PATH>"),
  ]);
}

function item(c) {
  const s = c.load();
  need(s.phase === "items", "no issue is waiting for an answer; begin again at --at start");
  if (c.result === "batch") return batch(c, s);
  if (c.result === "append") s.approved.push(s.issues[s.at].number);
  if (c.result === "skip") s.skipped += 1;
  s.at = c.result === "stop" ? s.issues.length : s.at + 1;
  if (s.at < s.issues.length) return show(c, s);
  if (s.approved.length === 0) return end(c, s, "no issue was approved");
  c.save({ ...s, phase: "end" });
  return c.answer("run", [s.approved.map((n) => [run(tool(`${SCRIPTS}/append-one.sh`, n)), mark(s, n)]), stamp(s), report(s)]);
}

function batch(c, s) {
  const wt = slashed(toWindowsPath(c.input || ""));
  need(wt && fs.existsSync(wt) && fs.statSync(wt).isDirectory(), "a batch needs --input <WORKTREE_PATH>, an existing linked worktree");
  const numbers = [...s.approved, ...s.issues.slice(s.at).map((i) => i.number)];
  const file = `${c.plansDir}/${c.sid}-issue-reconcile-numbers.txt`;
  try {
    fs.writeFileSync(file, `${numbers.join("\n")}\n`);
  } catch (e) {
    stop(`the issue numbers cannot be written: ${e.message}`);
  }
  c.save({ ...s, phase: "batch", batchWt: wt });
  return c.answer("run", [
    step("Even when the next command fails, carry out the steps after it: some issues may have been appended."),
    run(tool(`${SCRIPTS}/backfill-batch.sh`, { "--repo-dir": wt, "--numbers-file": file })),
    step("Commit and PR the appended entries as one change; leave .backfill-appended.txt out of it."),
    c.then("appended"),
  ]);
}

function appended(c) {
  const s = c.load();
  need(s.phase === "batch", "no batch was printed; begin again at --at start");
  const numbers = F.linesOf(readFile(`${s.batchWt}/.backfill-appended.txt`, "the list of the appended issues"));
  need(numbers.every((n) => /^[1-9]\d*$/.test(n)), "the list of the appended issues holds a line that is no issue number");
  if (numbers.length === 0) return end(c, s, "the batch appended nothing");
  c.save({ ...s, phase: "end" });
  return c.answer("run", [numbers.map((n) => mark(s, n)), stamp(s), report(s)]);
}

F.runDriver({
  name: "issue-reconcile",
  file: `${SCRIPTS}/issue-reconcile-driver.js`,
  points: {
    start: { run: start },
    scan: { input: "text", run: scan },
    item: { results: ["append", "skip", "stop", "batch"], input: "text?", inputIsPath: true, run: item },
    appended: { run: appended },
  },
}, process.argv.slice(2));
