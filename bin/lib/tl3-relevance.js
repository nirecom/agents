"use strict";
// Which TL3 tests a diff can break (#3333).
// Usage: node bin/lib/tl3-relevance.js <target-root>; stdin holds `diff<TAB><path>` and
// `candidate<TAB><path>` lines. Prints the selected candidates as they were spelled, exit 0; any other
// exit means no answer. A TL3 that cannot be decided is selected: a missed test is worse than an extra one.

const fs = require("fs");
const path = require("path");
const { readHeaders, readTl3Select } = require("../../hooks/lib/test-gates/headers");
const { toWindowsPath } = require("../../hooks/lib/branch-diff");
const { openTree } = require("./tl3-relevance/tree");

// Each loader declares the extensions and shebang interpreters it reads.
const LOADERS = [
  require("./tl3-relevance/loads-js"),
  require("./tl3-relevance/loads-sh"),
  require("./tl3-relevance/loads-md"),
];

const LAUNCH_HELPERS = ["tests/lib/tl3-claude.sh", "tests/lib/tl3-claude.js", "tests/lib/tl3-claude-bin.sh",
  "tests/lib/tl3-launch-policy.js", "tests/lib/tl3-fixture-home.sh", "hooks/lib/tl3-launch-ledger.js"];
const HELPER_NAME = /tl3[-_]claude|spawn(?:Sync)?Tl3|tl3[-_]fixture[-_]home|tl3[-_]launch/i;

const noLoads = () => ({ deps: [], undecided: [] });
const DATA_EXTS = [".json", ".jsonl", ".yaml", ".yml", ".txt"];
const loadsBy = (key) => Object.fromEntries(LOADERS.flatMap((l) => l[key].map((k) => [k, l.loads])));
const LOADS_BY_EXT = { ...loadsBy("extensions"), ...Object.fromEntries(DATA_EXTS.map((e) => [e, noLoads])) };
const LOADS_BY_INTERPRETER = loadsBy("interpreters");

const slash = (p) => p.replace(/\\/g, "/");
const withoutExt = (rel) => rel.slice(0, rel.length - path.posix.extname(rel).length);

function loadsReader(rel, text) {
  const ext = path.posix.extname(rel).toLowerCase();
  if (ext) return LOADS_BY_EXT[ext];
  const m = /^#!\s*(?:\S*\/)?(?:env\s+(?:-S\s+)?)?(?:\S*\/)?(\S+)/.exec(text);
  return m ? LOADS_BY_INTERPRETER[m[1]] : undefined;
}

// fileLoads(tree, rel) -> { deps, undecided } of one declared file.
function fileLoads(tree, rel) {
  let text;
  try {
    if (tree.isLink(rel)) return { deps: [], undecided: [`${rel} is a symbolic link`] };
    text = tree.read(rel);
  } catch (e) {
    return { deps: [], undecided: [`${rel} cannot be read (${e.code || e.message})`] };
  }
  const reader = loadsReader(rel, text);
  return reader ? reader(tree, rel, text) : { deps: [], undecided: [`${rel} is of a kind that is not examined`] };
}

// targetLoads(tree, target) -> the files a change to which can break the declared target.
function targetLoads(tree, target) {
  const below = tree.under(target);
  const files = tree.has(target) ? [target] : below;
  if (!files.length) return { deps: [], undecided: [`${target} does not exist`] };
  const loads = files.map((f) => fileLoads(tree, f));
  return {
    deps: [...files, ...tree.under(withoutExt(target)), ...loads.flatMap((l) => l.deps)],
    undecided: loads.flatMap((l) => l.undecided),
  };
}

function usesLaunchHelper(tree, rel, body) {
  if (HELPER_NAME.test(body)) return true;
  try {
    return tree.under(withoutExt(rel)).some((f) => HELPER_NAME.test(tree.read(f)));
  } catch {
    return true;
  }
}

// judge(ctx, rel) -> { related: [reason], undecided: [reason] }; both empty means not selected.
function judge({ tree, diff, loadsOf }, rel) {
  const related = [rel, ...tree.under(withoutExt(rel))].filter((f) => diff.has(f)).map((f) => `${f} changed`);
  let body;
  try {
    body = tree.read(rel);
  } catch (e) {
    return { related, undecided: [`${rel} cannot be read (${e.code || e.message})`] };
  }
  const declared = readTl3Select(body);
  if (declared && declared.value === "always") related.push(`TL3-select: always (${declared.reason})`);
  if (LAUNCH_HELPERS.some((h) => diff.has(h)) && usesLaunchHelper(tree, rel, body)) related.push("a launch helper changed");
  const undecided = declared && declared.value !== "always" ? [`unknown TL3-select value: ${declared.value}`] : [];
  const targets = readHeaders(body, rel).tests.replace(/^.*?Tests:/, "").split(",")
    .map((t) => slash(t.trim()).replace(/^\.\//, "").replace(/\/+$/, "")).filter(Boolean);
  if (!targets.length) undecided.push("no Tests: header");
  for (const target of targets) {
    const loads = loadsOf(target);
    related.push(...new Set(loads.deps.filter((f) => diff.has(f)).map((f) => `${target}: ${f} changed`)));
    undecided.push(...loads.undecided);
  }
  return { related, undecided };
}

// git prints a path with non-ASCII bytes as a C-quoted string (core.quotePath).
function unquoteGitPath(p) {
  if (!/^".*"$/.test(p)) return p;
  const bytes = p.slice(1, -1).replace(/\\([0-7]{3}|.)/g, (_, c) => (c.length === 3 ? String.fromCharCode(parseInt(c, 8)) : c));
  return Buffer.from(bytes, "latin1").toString("utf8");
}

// judgeAll(rootArg, diffPaths, candidates) -> [{ candidate, related, undecided }]
function judgeAll(rootArg, diffPaths, candidates) {
  const root = path.resolve(toWindowsPath(rootArg));
  const diff = new Set(diffPaths.map(unquoteGitPath));
  const tree = openTree(root, diff);
  const cache = new Map();
  const loadsOf = (target) => {
    if (!cache.has(target)) cache.set(target, targetLoads(tree, target));
    return cache.get(target);
  };
  return candidates.map((candidate) => {
    const rel = slash(path.relative(root, path.resolve(root, toWindowsPath(candidate))));
    return { candidate, ...judge({ tree, diff, loadsOf }, rel) };
  });
}

function main() {
  const lines = { diff: [], candidate: [] };
  for (const line of fs.readFileSync(0, "utf8").split("\n").filter(Boolean)) {
    const tab = line.indexOf("\t");
    const kind = line.slice(0, Math.max(tab, 0));
    if (!Object.hasOwn(lines, kind)) throw new Error(`unknown input line: ${line}`);
    lines[kind].push(line.slice(tab + 1));
  }
  if (!process.argv[2]) throw new Error("usage: node bin/lib/tl3-relevance.js <target-root>");
  if (!lines.candidate.length) return;
  const selected = judgeAll(process.argv[2], lines.diff, lines.candidate).filter((r) => r.related.length || r.undecided.length);
  process.stdout.write(selected.map((r) => `${r.candidate}\n`).join(""));
}

if (require.main === module) main();

module.exports = { judgeAll };
