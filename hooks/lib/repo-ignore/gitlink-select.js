"use strict";
// Leftover worktree gitlink selection (#3166), shared by the pre-commit check and the SessionStart
// cleanup: under .claude/worktrees/, mode 160000, not in HEAD, not a submodule path of the index's
// .gitmodules. Pure: git's own config parser reads .gitmodules; the caller injects runGit.

const WORKTREE_BASE_PREFIX = ".claude/worktrees/";
const GITMODULES_SPECS = [":.gitmodules", ":1:.gitmodules", ":2:.gitmodules", ":3:.gitmodules"];
const GITMODULES_STAGES_INPUT = GITMODULES_SPECS.map((s) => `${s}\n`).join("");
const SUBMODULE_KEY_HEAD = "submodule.";
const SUBMODULE_KEY_TAIL = ".path";

// memberOf(x, p) — x may be a Set-like (has), a predicate or an array.
function memberOf(x, p) {
  if (x === null || x === undefined) return false;
  if (typeof x.has === "function") return x.has(p);
  if (typeof x === "function") return Boolean(x(p));
  if (Array.isArray(x)) return x.includes(p);
  return false;
}

// -> [path] of the { path, mode } entries meeting all four conditions.
function selectLeftoverGitlinks(entries, { inHead, submodulePaths } = {}) {
  return (entries || [])
    .filter((e) => e && typeof e.path === "string" && e.mode === "160000")
    .map((e) => e.path)
    .filter((p) => p.startsWith(WORKTREE_BASE_PREFIX) && p.length > WORKTREE_BASE_PREFIX.length)
    .filter((p) => !memberOf(inHead, p) && !memberOf(submodulePaths, p));
}

// -> { state: "absent" } | { state: "blob", oid } | { state: "unreadable" } from cat-file --batch-check.
function readGitmodulesStages(stdout) {
  const lines = String(stdout || "").split("\n").map((l) => l.replace(/\r$/, ""));
  if (lines[lines.length - 1] === "") lines.pop();
  if (lines.length !== GITMODULES_SPECS.length) return { state: "unreadable" };
  const missing = lines.map((l, i) => l === `${GITMODULES_SPECS[i]} missing`);
  if (!missing.slice(1).every(Boolean)) return { state: "unreadable" };
  if (missing[0]) return { state: "absent" };
  const m = /^([0-9a-f]{40,64}) blob \d+$/.exec(lines[0]);
  return m ? { state: "blob", oid: m[1] } : { state: "unreadable" };
}

function gitmodulesConfigArgs(oid) {
  return ["config", `--blob=${oid}`, "--no-includes", "--null", "--list"];
}

// -> Set of submodule.<name>.path values of a `config --null --list` output.
function submodulePathsFromConfigList(stdout) {
  const paths = new Set();
  for (const rec of String(stdout || "").split("\0")) {
    const nl = rec.indexOf("\n");
    if (nl === -1) continue;
    const key = rec.slice(0, nl).toLowerCase();
    const value = rec.slice(nl + 1);
    const nameLen = key.length - SUBMODULE_KEY_HEAD.length - SUBMODULE_KEY_TAIL.length;
    if (key.startsWith(SUBMODULE_KEY_HEAD) && key.endsWith(SUBMODULE_KEY_TAIL) && nameLen > 0 && value !== "") paths.add(value);
  }
  return paths;
}

// readSubmodulePaths(runGit) — runGit(args, input) -> { ok, stdout }. -> { ok: true, paths } | { ok: false, reason }
function readSubmodulePaths(runGit) {
  const stages = runGit(["cat-file", "--batch-check"], GITMODULES_STAGES_INPUT);
  if (!stages || !stages.ok) return { ok: false, reason: "cat-file --batch-check did not finish" };
  const st = readGitmodulesStages(stages.stdout);
  if (st.state === "absent") return { ok: true, paths: new Set() };
  if (st.state !== "blob") return { ok: false, reason: ".gitmodules in the index is unmerged or not a blob" };
  const list = runGit(gitmodulesConfigArgs(st.oid));
  if (!list || !list.ok) return { ok: false, reason: "git config could not read .gitmodules" };
  return { ok: true, paths: submodulePathsFromConfigList(list.stdout) };
}

module.exports = {
  WORKTREE_BASE_PREFIX,
  GITMODULES_STAGES_INPUT,
  selectLeftoverGitlinks,
  readGitmodulesStages,
  gitmodulesConfigArgs,
  submodulePathsFromConfigList,
  readSubmodulePaths,
};
