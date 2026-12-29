"use strict";
// bin/lib/review-groups/fallback-plan.js — starts a grouped fallback review (#3373): one input per file group.
// Usage: fallback-plan.js --dir <run dir> --session <sid> --format <security-code|test-review> --round <n> --form <n>
//   --repo <dir> --plans-dir <dir> --max-id <n> [--draft <file>] [--base-partial 1]
// The run dir holds what rg_plan wrote, prior.txt and anchors.txt; for security-code common.md as well.
// Prints FALLBACK_RUN=, the FALLBACK_GROUP= / FALLBACK_INPUT= / FALLBACK_GROUP_REPORT= lines of each group, and NEXT:.
// Exit: 0 written, 1 a file or an earlier concern is in no group or in two, 2 wrong argument.
const crypto = require("node:crypto");
const { CliError, parseArgs, positive, readText, readManifest, writeText, printable, runCli } = require("./cli");
const { priorConcerns } = require("./prior-groups");
const { slashed, sha256, isTestReview, inRun, saveRun, writeAttempt, printGroups } = require("./fallback-run");
const { sentPath, readSent } = require("../review-baseline/records");
const { readDroppedOrFail } = require("../review-baseline/store");

const zList = (file) => readText(file, 1).split("\0").filter(Boolean);
const union = (...lists) => Array.from(new Set(lists.flat())).sort();

function checkManifest(manifest, oversize) {
  const holders = new Map();
  for (const group of manifest.groups) {
    for (const file of group.files) holders.set(file, [...(holders.get(file) || []), group.id]);
  }
  for (const file of manifest.files.filter((f) => !f.withheld)) {
    const held = holders.get(file.path) || [];
    const isRight = file.group === null ? held.length === 0 && oversize.includes(file.path) : held.length === 1 && held[0] === file.group;
    if (!isRight) throw new CliError(1, `GROUP-PLAN-MISMATCH: in ${held.length} group(s): ${printable(file.path)}`);
  }
}

// renderedConcerns(text) -> Map(id -> {text, isOpen}) from "- C1 [HIGH] OPEN <text>".
function renderedConcerns(text) {
  const rows = Array.from(text.matchAll(/^- (C\d+) (\[(?:HIGH|MEDIUM|LOW)\]) (\w+) ?(.*)$/gm));
  return new Map(rows.map(([, id, severity, state, body]) => [id, { text: `${severity} ${body}`, isOpen: state === "OPEN" }]));
}

function readConcerns(run, manifest) {
  const rendered = renderedConcerns(readText(inRun(run, "prior.txt"), 1));
  const byName = new Map(priorConcerns(readText(inRun(run, "anchors.txt"), 1), manifest.files).map((c) => [c.name, c]));
  return Array.from(rendered, ([name, { text, isOpen }]) => {
    const { group = 1, files = [] } = byName.get(name) || {};
    if (!manifest.groups.some((g) => g.id === group)) throw new CliError(1, `GROUP-PLAN-MISMATCH: no group confirms ${name}`);
    return { name, group, files, text, isOpen };
  });
}

function deletedTests(draft) {
  const lines = draft.split(/\r?\n/);
  const at = lines.findIndex((line) => line.startsWith("## Deleted tests"));
  const end = lines.findIndex((line, i) => i > at && line.startsWith("## "));
  return at < 0 ? [] : lines.slice(at + 1, end < 0 ? undefined : end).filter((l) => l.startsWith("- ")).map((l) => l.slice(2));
}

function newRun(args, manifest) {
  const run = {
    run_id: crypto.randomBytes(8).toString("hex"),
    session: args.session, format: args.format, round: positive(args.round, "round"), form: positive(args.form, "form"),
    dir: slashed(args.dir), repo: slashed(args.repo), plans_dir: slashed(args["plans-dir"]),
    max_id: Number(args["max-id"]), base_partial: args["base-partial"] === "1", resends: 0,
  };
  const sent = readSent(run.session, run.format);
  if (!sent) throw new CliError(1, "no version sent for review is recorded");
  const dropped = readDroppedOrFail(run.session, run.format);
  const oversize = zList(inRun(run, "lists/oversize"));
  checkManifest(manifest, oversize);

  let deleted = [];
  let refused = [];
  if (isTestReview(run)) {
    const draft = readText(args.draft || "", 1);
    writeText(inRun(run, "draft.md"), draft);
    deleted = deletedTests(draft);
    refused = sent.dropped;
  }
  const grouped = manifest.files.filter((f) => f.group !== null).map((f) => f.path);
  Object.assign(run, {
    is_delta: sent.scope === "delta",
    sent_sha256: sha256(sentPath(run.session, run.format)),
    was_dropped: dropped.state === "pending" ? dropped.record.paths : [],
    oversize,
    unsendable: union(oversize, refused),
    shown: union(grouped, deleted),
    input_paths: union(manifest.files.filter((f) => !f.withheld).map((f) => f.path), deleted, refused),
    concerns: readConcerns(run, manifest),
  });
  run.groups = manifest.groups.map(({ id, files }) => ({
    id, files, ids: run.concerns.filter((c) => c.group === id && (c.isOpen || !isTestReview(run))).map((c) => c.name), attempts: [],
  }));
  run.current = run.groups.map((g) => g.id);
  return run;
}

function main(argv) {
  const args = parseArgs(argv, ["dir", "session", "format", "round", "form", "repo", "plans-dir", "max-id"], ["draft", "base-partial"]);
  const run = newRun(args, readManifest(`${args.dir}/manifest.json`, 1));
  writeText(inRun(run, "lists/shown"), run.shown.map((p) => `${p}\0`).join(""));
  for (const group of run.groups) writeAttempt(run, group, group.files, group.ids);
  saveRun(run);
  process.stdout.write(`FALLBACK_RUN=${inRun(run, "run.json")}\n`);
  printGroups(run);
}

runCli("fallback-plan.js", main);
