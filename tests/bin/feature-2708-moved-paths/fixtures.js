"use strict";
// Fixture of tests/bin/feature-2708-moved-paths.js (#2708): one real repo built by git fast-import,
// one shallow and one sparse clone of it, and the state every path of that history must get.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { spawnSync } = require("node:child_process");

const TARGET = "bin/sweep-issues/moved-paths.js";
const SCRIPT = path.resolve(__dirname, "..", "..", "..", TARGET);
let mod = null;
let loadError = "";
try {
  mod = require(SCRIPT);
} catch (err) {
  loadError = String(err.message).split("\n")[0];
}
function api(name) {
  if (mod === null) assert.fail(`cannot load ${TARGET}: ${loadError}`);
  assert.strictEqual(typeof mod[name], "function", `${TARGET} exports ${name}`);
  return mod[name];
}

const NON_ASCII = "docs/\u4ed5\u69d8.md";

// Files with different keys share no line, so git never pairs them as a rename; `~` marks an
// edited copy of the same key, which git pairs only by comparing contents.
function content(key) {
  const [base, edited] = key.split("~");
  const rows = Array.from({ length: 12 }, (_, i) => `${base} row ${i}`);
  if (edited !== undefined) rows[5] = `${base} edited ${edited}`;
  return `${rows.join("\n")}\n`;
}

// Each commit: paths to delete, then path -> content key to write.
const COMMITS = [
  { add: {
    "bin/keep.js": "keep", "bin/reborn.js": "reborn", "bin/plain-old.js": "plain",
    "bin/bulk-1-old.js": "bulk1", "bin/bulk-2-old.js": "bulk2", "bin/bulk-3-old.js": "bulk3",
    "tests/chain-a.sh": "chain", "bin/swing-a.js": "swing", "docs/spec.md": "spec",
    "bin/legacy/report/render.js": "render", "skills/scan/scripts/collect.sh": "collect",
    "tests/feature-lone.sh": "lone", "skills/a/lib/pick.js": "pick", "hooks/lib/twin.js": "twin",
    "docs/deep/ref/item.md": "item", "bin/split.js": "split", "hooks/gone.js": "gone",
    "bin/doomed-a.js": "doomed", "docs/guide.md": "guide", "rules/solo.md": "solo",
    "bin/late-old.js": "late", "hooks/late-gone.js": "lategone",
  } },
  { del: ["bin/plain-old.js", "bin/reborn.js", "tests/chain-a.sh", "bin/swing-a.js", "docs/spec.md", "bin/split.js", "bin/doomed-a.js"],
    add: { "bin/plain-new.js": "plain", "bin/reborn-copy.js": "reborn", "tests/bin/chain-b.sh": "chain", "bin/swing-b.js": "swing",
      [NON_ASCII]: "spec", "bin/split-one.js": "split", "bin/doomed-b.js": "doomed" } },
  { del: ["bin/bulk-1-old.js", "bin/bulk-2-old.js", "bin/bulk-3-old.js"],
    add: { "hooks/bulk-1-new.js": "bulk1~x", "hooks/bulk-2-new.js": "bulk2~x", "hooks/bulk-3-new.js": "bulk3~x" } },
  { del: ["tests/bin/chain-b.sh", "bin/swing-b.js"], add: { "tests/bin/chain-c.sh": "chain", "bin/swing-a.js": "swing", "bin/reborn.js": "rebornagain", "bin/split.js": "splitagain" } },
  { del: ["bin/swing-a.js", "bin/split.js", "bin/doomed-b.js"], add: { "bin/swing-b.js": "swing", "bin/split-two.js": "splitagain" } },
  { del: ["bin/legacy/report/render.js", "skills/scan/scripts/collect.sh", "tests/feature-lone.sh", "skills/a/lib/pick.js",
    "hooks/lib/twin.js", "docs/deep/ref/item.md", "hooks/gone.js", "docs/guide.md", "rules/solo.md"] },
  { add: {
    "bin/current/report/render.js": "render2", "bin/scan/scripts/collect.sh": "collect2", "tests/skills/feature-lone.sh": "lone2",
    "bin/lib/pick.js": "pick2", "hooks/pick.js": "pick3", "bin/x/twin.js": "twin2", "skills/y/twin.js": "twin3",
    "bin/ref/item.md": "item2", "hooks/ref/item.md": "item3", "tests/item.md": "item4", "docs/style-guide.md": "guide2",
  } },
  // The last commit is the only one whose changes a depth-2 clone can still read.
  { del: ["bin/late-old.js", "hooks/late-gone.js"], add: { "bin/late-new.js": "late" } },
];

const row = (p, state, target = null, reason = "") => ({ path: p, state, target, reason });
const picked = ({ path: p, state, target, reason }) => ({ path: p, state, target, reason });

const MANY = "multiple-targets";
const FULL_CASES = [
  { name: "tracked file", want: row("bin/keep.js", "exists") },
  { name: "untracked file", want: row("docs/notes/untracked.md", "exists") },
  { name: "renamed away, then created again", want: row("bin/reborn.js", "exists") },
  { name: "one rename", want: row("bin/plain-old.js", "moved", "bin/plain-new.js") },
  { name: "edited rename 1 beyond the configured limit", want: row("bin/bulk-1-old.js", "moved", "hooks/bulk-1-new.js") },
  { name: "edited rename 2 beyond the configured limit", want: row("bin/bulk-2-old.js", "moved", "hooks/bulk-2-new.js") },
  { name: "chain from its start", want: row("tests/chain-a.sh", "moved", "tests/bin/chain-c.sh") },
  { name: "chain from its middle", want: row("tests/bin/chain-b.sh", "moved", "tests/bin/chain-c.sh") },
  { name: "renamed back and forth", want: row("bin/swing-a.js", "moved", "bin/swing-b.js") },
  { name: "target name outside ASCII", want: row("docs/spec.md", "moved", NON_ASCII) },
  { name: "suffix: same parent directories", want: row("bin/legacy/report/render.js", "moved", "bin/current/report/render.js") },
  { name: "suffix: another top-level directory", want: row("skills/scan/scripts/collect.sh", "moved", "bin/scan/scripts/collect.sh") },
  { name: "suffix: file name only", want: row("tests/feature-lone.sh", "moved", "tests/skills/feature-lone.sh") },
  { name: "suffix: the longest match wins", want: row("skills/a/lib/pick.js", "moved", "bin/lib/pick.js") },
  { name: "suffix: two matches by file name", want: row("hooks/lib/twin.js", "ambiguous", null, MANY) },
  { name: "suffix: two longest matches of one length", want: row("docs/deep/ref/item.md", "ambiguous", null, MANY) },
  { name: "renamed twice to two living files", want: row("bin/split.js", "ambiguous", null, MANY) },
  { name: "deleted", want: row("hooks/gone.js", "gone") },
  { name: "rename target deleted later", want: row("bin/doomed-a.js", "gone") },
  { name: "deleted rename target itself", want: row("bin/doomed-b.js", "gone") },
  { name: "file name that only ends the same is no match", want: row("docs/guide.md", "gone") },
  { name: "untracked file is no move target", want: row("rules/solo.md", "gone") },
  { name: "never in the history", want: row("bin/never.js", "never-existed") },
  { name: "never in the history, same file name elsewhere", want: row("bin/nowhere/keep.js", "never-existed") },
  { name: "file outside the repo root", want: row("docs/../../outside.md", "never-existed") },
];

// Tracked files the sparse checkout leaves out, and the paths whose answer hangs on one of them.
const NOT_ON_DISK = ["bin/plain-new.js", "bin/split-one.js", "tests/skills/feature-lone.sh", "bin/x/twin.js", "bin/lib/pick.js"];
const sparseRow = (p) => row(p, "unknown", null, "not-on-disk");
const SPARSE_CASES = [
  { name: "the rename target is not on disk", want: sparseRow("bin/plain-old.js") },
  { name: "one of two rename targets is not on disk", want: sparseRow("bin/split.js") },
  { name: "suffix: the only match is not on disk", want: sparseRow("tests/feature-lone.sh") },
  { name: "suffix: one of two equal matches is not on disk", want: sparseRow("hooks/lib/twin.js") },
  { name: "suffix: the longest match is not on disk, a shorter one is", want: sparseRow("skills/a/lib/pick.js") },
];

function git(dir, args, input) {
  const done = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", input });
  assert.strictEqual(done.status, 0, `fixture git ${args.join(" ")}: ${done.stderr}`);
  return done.stdout.trim();
}

function fastImport() {
  const data = (text) => `data ${Buffer.byteLength(text)}\n${text}\n`;
  return COMMITS.map(({ del = [], add = {} }, i) => [
    "commit refs/heads/main\n",
    `committer t <t@example.com> ${1700000000 + i * 60} +0000\n${data(`c${i}`)}`,
    ...del.map((p) => `D ${p}\n`),
    ...Object.entries(add).map(([p, key]) => `M 100644 inline ${p}\n${data(content(key))}`),
  ].join("")).join("");
}

function makeRepos(tmp, gitInit) {
  const repo = path.join(tmp, "repo");
  const shallow = path.join(tmp, "shallow");
  const sparse = path.join(tmp, "sparse");
  gitInit(repo);
  git(repo, ["symbolic-ref", "HEAD", "refs/heads/main"]);
  // The user's git config must not weaken the scan: renames off, and a limit that skips edited ones.
  git(repo, ["config", "diff.renames", "false"]);
  git(repo, ["config", "diff.renameLimit", "1"]);
  git(repo, ["fast-import", "--quiet"], fastImport());
  git(repo, ["reset", "-q", "--hard"]);
  const head = git(repo, ["rev-parse", "HEAD"]);
  fs.mkdirSync(path.join(repo, "docs", "notes"));
  for (const name of ["untracked.md", "solo.md"]) fs.writeFileSync(path.join(repo, "docs", "notes", name), "x\n");
  fs.writeFileSync(path.join(tmp, "outside.md"), "x\n");
  git(tmp, ["-c", "core.hooksPath=/dev/null", "clone", "-q", "--depth", "2", pathToFileURL(repo).href, shallow]);
  git(tmp, ["clone", "-q", "--shared", "--no-checkout", "--config", "core.hooksPath=/dev/null", repo, sparse]);
  git(sparse, ["sparse-checkout", "set", "--no-cone", "--stdin"], ["/*", ...NOT_ON_DISK.map((p) => `!/${p}`), ""].join("\n"));
  git(sparse, ["checkout", "-q", "main"]);
  return { repo, shallow, sparse, head };
}

// `onLog(result)` may replace what the real `git log` answered.
function makeIo(onLog = (real) => real) {
  const calls = [];
  const run = (cmd, args, opts = {}) => {
    calls.push({ cmd, args, opts });
    const real = spawnSync(cmd, args, { encoding: "utf8", cwd: opts.cwd, input: opts.input, maxBuffer: 1 << 26 });
    return args.includes("log") ? onLog(real) : real;
  };
  return { io: { run }, calls };
}
const load = (repoRoot, onLog) => api("loadHistory")({ repoRoot }, makeIo(onLog).io);
const LOG_FAILED = () => ({ status: 128, stdout: "", stderr: "fatal: bad object", signal: null });

const makeFixtures = (tmp, gitInit) => ({ tmp, ...makeRepos(tmp, gitInit) });

module.exports = { TARGET, SCRIPT, FULL_CASES, SPARSE_CASES, MANY, LOG_FAILED, api, row, picked, makeIo, load, makeFixtures };
