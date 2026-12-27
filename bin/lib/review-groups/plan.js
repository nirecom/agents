"use strict";
// bin/lib/review-groups/plan.js — puts the changed files of one review into groups (#3337 Step 11).
// Usage: plan.js --chunks <chunks.json> --max-lines <n> --out <plan.json>
// Exit: 0 written, 1 a file is missing or listed twice (GROUP-PLAN-MISMATCH), 2 wrong argument or input.
const { CliError, parseArgs, positive, readText, readJson, writeText, printable, runCli } = require("./cli");

const MAX_FILES_PER_GROUP = 90;

const byPath = (a, b) => (a.path < b.path ? -1 : Number(a.path > b.path));

// Path order, each file followed by the changed files its chunk names (one step only).
function reviewOrder(files) {
  const placed = new Set();
  const order = [];
  const place = (file) => { placed.add(file.path); order.push(file); };
  for (const file of files) {
    if (placed.has(file.path)) continue;
    place(file);
    const text = readText(file.chunk_file, 2);
    files.filter((f) => !placed.has(f.path) && text.includes(f.path)).forEach(place);
  }
  return order;
}

function planGroups({ files, maxLines }) {
  const sorted = files.slice().sort(byPath);
  const sendable = sorted.filter((f) => !f.withheld);
  const groups = [];
  const groupIds = new Map();
  for (const file of reviewOrder(sendable.filter((f) => f.lines <= maxLines))) {
    let group = groups.at(-1);
    if (!group || group.lines + file.lines > maxLines || group.files.length >= MAX_FILES_PER_GROUP) {
      group = { id: groups.length + 1, files: [], lines: 0 };
      groups.push(group);
    }
    group.files.push(file.path);
    group.lines += file.lines;
    groupIds.set(file.path, group.id);
  }
  return {
    groups,
    files: sorted.map((f) => ({ ...f, group: groupIds.get(f.path) ?? null })),
    oversize: sendable.filter((f) => f.lines > maxLines).map((f) => f.path),
  };
}

// checkPlan(plan, files) — throws unless groups + oversize + withheld hold every input file exactly once.
function checkPlan(plan, files) {
  const fail = (why, path) => { throw new CliError(1, `GROUP-PLAN-MISMATCH: ${why}: ${printable(path)}`); };
  const assigned = new Map();
  const assign = (path, group) => {
    if (assigned.has(path)) fail("assigned twice", path);
    assigned.set(path, group);
  };
  for (const group of plan.groups) group.files.forEach((path) => assign(path, group.id));
  plan.oversize.forEach((path) => assign(path, null));
  files.filter((f) => f.withheld).forEach((f) => assign(f.path, null));

  const uniquePaths = (rows) => {
    const paths = new Set();
    for (const { path } of rows) {
      if (paths.has(path)) fail("listed twice", path);
      paths.add(path);
    }
    return paths;
  };
  const input = uniquePaths(files);
  const listed = uniquePaths(plan.files);
  for (const path of input) {
    if (!assigned.has(path)) fail("in no group", path);
    if (!listed.has(path)) fail("not listed", path);
  }
  for (const path of assigned.keys()) if (!input.has(path)) fail("not a changed file", path);
  for (const { path, group } of plan.files) {
    if (!input.has(path)) fail("not a changed file", path);
    if (group !== assigned.get(path)) fail("listed under another group", path);
  }
}

function readChunks(file) {
  const input = readJson(file, 2);
  const isRow = (f) => f && typeof f.path === "string" && f.path !== "" && Number.isSafeInteger(f.lines) && f.lines >= 0
    && (f.withheld === true || typeof f.chunk_file === "string");
  if (!input || !Array.isArray(input.files) || !input.files.every(isRow)) throw new CliError(2, `not a list of chunks: ${printable(file)}`);
  return input.files;
}

function report(plan) {
  const linesOf = new Map(plan.files.map((f) => [f.path, f.lines]));
  const named = (path) => `${printable(path)} (${linesOf.get(path)} lines)`;
  for (const g of plan.groups) {
    process.stderr.write(`review-groups: group ${g.id}/${plan.groups.length}: ${g.lines} lines: ${g.files.map(named).join(", ")}\n`);
  }
  for (const path of plan.oversize) process.stderr.write(`review-groups: oversize, not sent: ${named(path)}\n`);
}

function main(argv) {
  const args = parseArgs(argv, ["chunks", "max-lines", "out"]);
  const maxLines = positive(args["max-lines"], "max-lines");
  const files = readChunks(args.chunks);
  const plan = planGroups({ files, maxLines });
  checkPlan(plan, files);
  report(plan);
  writeText(args.out, `${JSON.stringify(plan, null, 2)}\n`);
}

if (require.main === module) runCli("plan.js", main);

module.exports = { MAX_FILES_PER_GROUP, planGroups, checkPlan };
