"use strict";
// existing-batch.js <edit-time|frontmatter> <fixture top> <list file> [<edited file>]
// Judges every path of the list (one per line) in one process, for
// feature-2411-gate-integration-existing.sh (#3318). <edited file>: the post-edit content of a
// one-path list; without it the edit writes what HEAD has.
// Prints `<class> <rel> <diagnostic>` per failure and exits 1; else `complete <mode> <n>`, exit 0.
if (process.env.TEST_FIXTURE_GROUP !== "feature-2411-gate-integration") {
  console.error("run through the feature-2411-gate-integration entry");
  process.exit(1);
}
const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const GATES = path.join(ROOT, "hooks", "lib", "test-gates");
const [mode, top, listFile, editedFile] = process.argv.slice(2);

const failures = new Set();
const noRuntime = new Set();
let current = "-";

const oneLine = (s) => String(s).replace(/\s+/g, " ").trim();
const failed = (kind, rel, text) => failures.add(`${kind} ${rel} ${oneLine(text)}`);
const linesOf = (s) => s.split(/\r?\n/).filter(Boolean);

const realSpawnSync = childProcess.spawnSync;

// isAnswer — a child that answered: status 0, or an analyzer that counted and found no case unit.
// The product folds a timeout and an unreadable file into the same rc 1, so it is read here.
function isAnswer(args, r) {
  if (r.error || r.signal) return false;
  if (r.status === 0) return true;
  return r.status === 1 && args.includes("case-count") && String(r.stderr || "").includes("no case unit");
}

// Installed before any product module loads. The fixture does not change while this process runs,
// so an equal call gets the first answer.
function watchChildren() {
  const seen = new Map();
  childProcess.spawnSync = (command, ...rest) => {
    const args = Array.isArray(rest[0]) ? rest[0] : [];
    const options = (Array.isArray(rest[0]) ? rest[1] : rest[0]) || {};
    const input = options.input === undefined ? null : Buffer.from(options.input).toString("base64");
    const key = JSON.stringify([command, args, options.cwd || "", input, options.encoding || ""]);
    if (seen.has(key)) return seen.get(key);
    const r = realSpawnSync(command, ...rest);
    if (!isAnswer(args, r)) {
      const how = r.error ? r.error.code || r.error.message : `status=${r.status} signal=${r.signal}`;
      failed("process-failure", current, `${path.basename(command)} ${args.join(" ").slice(0, 200)}: ${how} ${String(r.stderr || "").slice(0, 200)}`);
    }
    seen.set(key, r);
    return r;
  };
}

function fixtureGit(...args) {
  const r = realSpawnSync("git", ["-C", top, "-c", "core.quotePath=false", ...args], { encoding: "utf8", maxBuffer: 1 << 26, windowsHide: true });
  if (r.error || r.status !== 0) throw new Error(`git ${args[0]}: ${r.error || r.stderr}`);
  return linesOf(r.stdout);
}

// sameSet — reports the paths only one of the two lists has.
function sameSet(label, got, want) {
  const g = new Set(got);
  const w = new Set(want);
  for (const rel of w) if (!g.has(rel)) failed("undecidable", rel, `not ${label}`);
  for (const rel of g) if (!w.has(rel)) failed("undecidable", rel, `${label}, but not in the list`);
}

const languageOf = (rel) => {
  const m = require(path.join(GATES, "registry")).match(rel);
  return m ? m.id : "unregistered";
};

// notChecked — a line that says a check did not run; an absent runtime is the one accepted reason.
function notChecked(rel, line) {
  if (/code=SELF_IMPL_CHECK_RUNTIME_UNAVAILABLE\b/.test(line)) {
    noRuntime.add(languageOf(rel === "-" ? (/tests\/[^\s:]+/.exec(line) || [""])[0] : rel));
    return true;
  }
  if (!/^WARN: /.test(line) && !line.includes("self-impl op failed")) return false;
  failed("not-checked", rel, line);
  return true;
}

function runCli(name, argv) {
  const { run } = require(path.join(ROOT, "bin", name, "cli.js"));
  let out = "";
  let err = "";
  const rc = run({
    argv, cwd: top, env: process.env,
    stdout: { write: (s) => { out += s; } },
    stderr: { write: (s) => { err += s; } },
  });
  return { rc, out: linesOf(out), err: linesOf(err) };
}

function judgeRun(rel, name, argv) {
  const { rc, out, err } = runCli(name, argv);
  let explained = rc === 0;
  for (const line of [...out, ...err]) {
    if (/^HIGH: /.test(line)) {
      failed("violation", rel, line);
      explained = true;
    } else if (!notChecked(rel, line)) failed("undecidable", rel, `${name}: ${line}`);
  }
  if (!explained || (rc !== 0 && rc !== 1)) failed("undecidable", rel, `${name}: rc=${rc}`);
}

function judgeRecords(rel, file) {
  const { records } = require(path.join(GATES, "case-records.js"));
  const r = records(file, rel);
  if (r.state === "unavailable") noRuntime.add(languageOf(rel));
  else if ((r.state === "malformed" && r.reason === "reader") || r.state === "uncertain") {
    failed("read-failure", rel, `case records: ${r.state} ${r.reason}`);
  } else if (!["conforming", "none", "malformed"].includes(r.state)) {
    failed("undecidable", rel, `case records: ${r.state} ${r.reason}`);
  }
}

function editTime(rels) {
  const inHead = new Set(fixtureGit("ls-tree", "-r", "--name-only", "HEAD"));
  for (const rel of rels) if (!inHead.has(rel)) failed("undecidable", rel, "not in the fixture HEAD");
  for (const line of fixtureGit("status", "--porcelain")) failed("undecidable", "-", `fixture not clean: ${line}`);
  if (failures.size > 0) return;

  const { selectRuns } = require(path.join(ROOT, "hooks", "lib", "block-case-markers", "select-runs.js"));
  const { checkerArgs } = require(path.join(ROOT, "hooks", "lib", "block-case-markers", "run-checker.js"));
  const fileOf = (rel) => path.join(top, ...rel.split("/"));
  const states = rels.map((rel) => {
    const head = fs.readFileSync(fileOf(rel));
    return { rel, top, head, post: editedFile ? fs.readFileSync(editedFile, "utf8") : head.toString("utf8") };
  });
  const { runs, notes } = selectRuns(states, { proseReadOff: () => false });
  for (const note of notes) if (!notChecked("-", note)) failed("undecidable", "-", note);

  const clisOf = new Map(rels.map((rel) => [rel, []]));
  for (const run of runs) clisOf.get(run.rel).push(...run.clis);
  for (const [rel, clis] of clisOf) {
    current = rel;
    const headCopy = fileOf(rel);
    const tmpFile = editedFile || headCopy;
    try {
      if (clis.length === 0) failed("undecidable", rel, "no check selected");
      for (const cli of clis) judgeRun(rel, path.basename(cli, ".sh"), checkerArgs({ cli, rel, tmpFile, headCopy }));
      judgeRecords(rel, tmpFile);
    } catch (e) {
      failed("undecidable", rel, e.message);
    }
  }
  current = "-";
}

function frontmatter(rels) {
  sameSet("staged", fixtureGit("diff", "--cached", "--name-only"), rels);
  if (failures.size > 0) return;

  // stagedCheck skips an unselected or unreadable file in silence; checkContent sees every other one.
  const content = require(path.join(GATES, "frontmatter", "content.js"));
  const { checkContent } = content;
  const judged = [];
  content.checkContent = (f, ...rest) => {
    judged.push(f);
    return checkContent(f, ...rest);
  };
  const { rc, err } = runCli("check-test-frontmatter", ["--staged", ...rels]);
  sameSet("judged", judged, rels);
  const missing = err.filter((l) => l.startsWith("MISSING_HARNESS_SOURCE: "));
  for (const line of missing) failed("violation", line.slice("MISSING_HARNESS_SOURCE: ".length), line);
  // rc 1 for the header rules some tracked tests predate is accepted.
  const others = err.filter((l) => !missing.includes(l) && !notChecked("-", l));
  if ((rc !== 0 && rc !== 1) || (rc === 1 && missing.length + others.length === 0)) {
    failed("undecidable", "-", `check-test-frontmatter: rc=${rc} ${others.slice(0, 3).join(" ")}`);
  }
}

const MODES = { "edit-time": editTime, frontmatter };
let total = 0;
try {
  if (!MODES[mode]) throw new Error(`unknown mode: ${mode}`);
  const rels = linesOf(fs.readFileSync(listFile, "utf8"));
  total = rels.length;
  if (total === 0) throw new Error("the list is empty");
  if (editedFile && total !== 1) throw new Error("an edited file takes a list of one path");
  watchChildren();
  MODES[mode](rels);
} catch (e) {
  failed("undecidable", current, e.message);
}
if (noRuntime.size > 0) console.log(`runtime not installed: ${[...noRuntime].join(", ")}`);
for (const line of failures) console.log(line);
if (failures.size > 0) process.exitCode = 1;
else console.log(`complete ${mode} ${total}`);
