"use strict";
// bin/lib/review-groups/fallback-settle.js — settles a grouped fallback review (#3373): asks once more for what the
// reports left out, then writes the merged report and settled.json. Caller: bin/settle-fallback-review.
// Usage: fallback-settle.js --run <run.json> [--versions <file>] [--list 1]
//   --versions  security-code: NUL-ended path and worktree entry ("<oid>\t<mode>" or "-") by turns
// Prints the groups to ask again, or FALLBACK_REPORT= and FALLBACK_COMPLETENESS=; NEXT: last.
// Exit: 0 printed, 1 the run cannot be settled, 2 wrong argument.
const fs = require("node:fs");
const { CliError, parseArgs, readText, readJson, writeText, runCli } = require("./cli");
const { slashed, sha256, isTestReview, inRun, readRun, saveRun, readSentRecord, writeAttempt, printGroups } = require("./fallback-run");
const { readReport } = require("./fallback-reports");
const { mergeScans, mergeTests } = require("./fallback-merge");
const { unreadTargets } = require("../review-baseline/served");
const { toWindowsPath } = require("../review-baseline/git");

const isFullTestReview = (run) => isTestReview(run) && !run.is_delta;
const sorted = (paths) => Array.from(new Set(paths)).sort();

// changedSince(run, sent, versions) -> Set of the shown paths whose version is no longer the one sent.
function changedSince(run, sent, versions) {
  if (isTestReview(run)) {
    return new Set(unreadTargets({ cwd: toWindowsPath(run.repo), sent, readLog: null, declared: new Set(), paths: run.shown }));
  }
  if (!versions) throw new CliError(2, "--versions is required for security-code");
  const now = new Map();
  const items = readText(versions, 1).split("\0");
  for (let i = 0; i + 1 < items.length; i += 2) now.set(items[i], items[i + 1]);
  const sentEntry = (p) => (sent.entries[p] === "-" ? "-" : `${sent.entries[p]}\t${sent.modes[p]}`);
  return new Set(run.shown.filter((p) => now.get(p) !== sentEntry(p)));
}

const readGroups = (run) => run.groups.map((group) => ({
  id: group.id, files: group.files, group, attempts: group.attempts.map((a) => ({ ...a, report: readReport(run, a.report) })),
}));
const validOf = ({ attempts }) => attempts.filter((a) => a.report.isValid);

// resends(run, read, changed) -> [{group, files, ids}]: the group without a valid report as a whole, else the tests its
// report neither declared read nor UNREVIEWED.
function resends(run, read, changed) {
  const canSend = (p) => !changed.has(p) && !run.unsendable.includes(p);
  return read.flatMap(({ group, files, ...rest }) => {
    const valid = validOf(rest).at(-1);
    if (!valid) {
      const again = files.filter(canSend);
      return files.length > 0 && again.length === 0 ? [] : [{ group, files: again, ids: group.ids }];
    }
    if (!isFullTestReview(run)) return [];
    const { read: opened, declared } = valid.report;
    const again = valid.files.filter((p) => !opened.includes(p) && !declared.includes(p)).filter(canSend);
    if (again.length === 0) return [];
    const isAbout = (c) => group.ids.includes(c.name) && c.files.some((p) => again.includes(p));
    return [{ group, files: again, ids: run.concerns.filter(isAbout).map((c) => c.name) }];
  });
}

function unreviewedOf(run, read, changed) {
  const out = [...changed, ...run.unsendable];
  for (const { files, ...rest } of read) {
    const valid = validOf(rest);
    for (const p of files) {
      const last = valid.filter((a) => a.files.includes(p)).at(-1);
      if (!last || last.report.declared.includes(p) || (isFullTestReview(run) && !last.report.read.includes(p))) out.push(p);
    }
    for (const a of valid) out.push(...a.report.declared.filter((p) => !a.files.includes(p) && run.input_paths.includes(p)));
  }
  return out;
}

function coverage(run, read, changed) {
  const whole = sorted([...run.input_paths, ...run.unsendable]);
  if (!read.some((g) => validOf(g).length > 0)) return { completeness: "ABSENT", dropped: whole };
  if (run.base_partial) return { completeness: "PARTIAL", dropped: whole };
  const dropped = sorted(unreviewedOf(run, read, changed));
  return { completeness: dropped.length > 0 ? "PARTIAL" : "COMPLETE", dropped };
}

function printSettled({ format, report, completeness }) {
  const next = format === "test-review"
    ? `run /review-tests with the argument fallback-report=${report}; its RT-3 passes that report to skills/review-tests/scripts/run-fallback-review.sh`
    : `rerun bin/run-codex-review-loop with the arguments of the first call plus --prestaged-report "${report}" --prestaged-producer security-scanner --prestaged-exec ${completeness}`;
  process.stdout.write(`FALLBACK_REPORT=${report}\nFALLBACK_COMPLETENESS=${completeness}\nNEXT: ${next}\n`);
}

function settle(run, read, changed) {
  const { completeness, dropped } = coverage(run, read, changed);
  const { lines, hasFirstReviews } = isTestReview(run) ? mergeTests(run, read) : mergeScans(read, completeness === "COMPLETE");
  const report = inRun(run, "merged-report.md");
  writeText(report, `${lines.join("\n")}\n`);
  const settled = {
    run_id: run.run_id, session: run.session, format: run.format, round: run.round,
    report, report_sha256: sha256(report), completeness, dropped, unsendable: run.unsendable,
    first_reviews: hasFirstReviews, was_dropped: run.was_dropped.length > 0, sent_sha256: run.sent_sha256,
  };
  writeText(inRun(run, "settled.json"), `${JSON.stringify(settled, null, 2)}\n`);
  return settled;
}

// settledOf(run) — the result this run already has, or null.
function settledOf(run) {
  const file = inRun(run, "settled.json");
  if (!fs.existsSync(toWindowsPath(file))) return null;
  const settled = readJson(file, 1);
  return settled.run_id === run.run_id ? settled : null;
}

function main(argv) {
  const args = parseArgs(argv, ["run"], ["versions", "list"]);
  const run = readRun(args.run);
  if (slashed(args.run) !== inRun(run, "run.json")) throw new CliError(2, `the run file belongs to ${run.dir}`);
  const done = settledOf(run);
  if (done) return printSettled(done);
  if (args.list) return printGroups(run);

  const changed = changedSince(run, readSentRecord(run), args.versions);
  const read = readGroups(run);
  const again = run.resends === 0 ? resends(run, read, changed) : [];
  if (again.length === 0) return printSettled(settle(run, read, changed));
  for (const { group, files, ids } of again) writeAttempt(run, group, files, ids);
  run.current = again.map(({ group }) => group.id);
  run.resends = 1;
  saveRun(run);
  return printGroups(run);
}

if (require.main === module) runCli("settle-fallback-review", main);

module.exports = { settledOf };
