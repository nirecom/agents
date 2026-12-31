"use strict";
// Prompt files of one git version: their text, their length in code points, and what was renamed.
//   resolveTree(root, ref)            tree id, or an Error with code UNRESOLVED_REF
//   promptTexts(root, ref)            Map of repo-relative path to text
//   promptSizes(root, ref)            Map of repo-relative path to code points
//   renamedFrom(root, base, commit)   Map of new path to old path, over the whole repo

const { spawnSync } = require("node:child_process");
const { withoutGitRepoEnv } = require("../../../hooks/lib/main-worktree");

// Not size-classify's matchesKind("prompt"): that one leaves out CLAUDE.md and rules/docs/history.md.
const PROMPT_FILE = /^(CLAUDE\.md|skills\/(.+\/)?SKILL\.md|(rules|agents|skills\/_shared)\/.+\.md)$/;
const TREE_ENTRY = /^100\d{3} blob ([0-9a-f]+)\t(.+)$/s;
const LF = 10;

const charCount = (text) => Array.from(text).length;

function git(root, args, input) {
  const done = withoutGitRepoEnv(() =>
    spawnSync("git", ["-C", root, ...args], { input, maxBuffer: 256 * 1024 * 1024, windowsHide: true }));
  if (done.error) throw done.error;
  return done;
}

function gitOrThrow(root, args, input) {
  const done = git(root, args, input);
  if (done.status !== 0) throw new Error(`git ${args[0]} failed: ${done.stderr.toString("utf8").trim()}`);
  return done.stdout;
}

function resolveTree(root, ref) {
  const done = ref.startsWith("-") ? null : git(root, ["rev-parse", "--verify", "--quiet", `${ref}^{tree}`]);
  if (done === null || done.status !== 0) {
    throw Object.assign(new Error(`not a commit or tree of this repo: ${ref}`), { code: "UNRESOLVED_REF" });
  }
  return done.stdout.toString("utf8").trim();
}

// `cat-file --batch` answers each id, in order, with "<oid> blob <bytes>\n<content>\n".
function readBlobs(root, oids) {
  const out = gitOrThrow(root, ["cat-file", "--batch"], oids.join("\n") + "\n");
  let pos = 0;
  return oids.map((oid) => {
    const headerEnd = out.indexOf(LF, pos);
    const header = out.toString("utf8", pos, headerEnd);
    const match = /^[0-9a-f]+ blob (\d+)$/.exec(header);
    if (!match) throw new Error(`git cat-file could not read ${oid}: ${header}`);
    const start = headerEnd + 1;
    const end = start + Number(match[1]);
    pos = end + 1;
    return out.toString("utf8", start, end);
  });
}

function promptTexts(root, ref) {
  const listing = gitOrThrow(root, ["ls-tree", "-r", "-z", "--full-tree", resolveTree(root, ref)]).toString("utf8");
  const entries = listing.split("\0").map((entry) => TREE_ENTRY.exec(entry)).filter((m) => m && PROMPT_FILE.test(m[2]));
  if (entries.length === 0) return new Map();
  const texts = readBlobs(root, entries.map((m) => m[1]));
  return new Map(entries.map((m, i) => [m[2], texts[i]]));
}

function promptSizes(root, ref) {
  return new Map([...promptTexts(root, ref)].map(([file, text]) => [file, charCount(text)]));
}

// -l0: past git's default limit a rename would silently count as a new file.
function renamedFrom(root, base, commit) {
  const trees = [resolveTree(root, base), resolveTree(root, commit)];
  const args = ["diff-tree", "-r", "-M", "-l0", "-z", "--name-status", "--diff-filter=R", ...trees];
  const fields = gitOrThrow(root, args).toString("utf8").split("\0");
  const pairs = new Map();
  for (let i = 0; i + 2 < fields.length; i += 3) pairs.set(fields[i + 2], fields[i + 1]);
  return pairs;
}

module.exports = { charCount, resolveTree, promptTexts, promptSizes, renamedFrom };
