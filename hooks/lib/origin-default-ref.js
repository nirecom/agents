"use strict";
// origin's default branch ref (#3145 S10, #3193 D4): refs/remotes/origin/HEAD, then
// refs/remotes/origin/<DEFAULT_BRANCHES>, then local refs/heads/<DEFAULT_BRANCHES>; null when none resolves.
// Git runs only through the injected runGit(args) -> { status, stdout } | null, so hooks and bin share it.

// The same env override and fallback as hooks/lib/merge-detect.js getProtectedBranches.
const DEFAULT_BRANCHES = Object.freeze(["main", "master"]);

const ok = (r) => Boolean(r) && r.status === 0;
const out = (r) => String((r && r.stdout) || "").trim();

function defaultBranches() {
  const env = String(process.env.DEFAULT_BRANCHES || "").split(",").map((s) => s.trim()).filter(Boolean);
  return env.length ? env : DEFAULT_BRANCHES.slice();
}

function originDefaultRef(runGit) {
  const head = runGit(["symbolic-ref", "-q", "refs/remotes/origin/HEAD"]);
  if (ok(head) && out(head) !== "") return out(head);
  const refs = defaultBranches().map((b) => `refs/remotes/origin/${b}`)
    .concat(defaultBranches().map((b) => `refs/heads/${b}`));
  return refs.find((ref) => ok(runGit(["rev-parse", "--verify", "-q", ref]))) || null;
}

module.exports = { DEFAULT_BRANCHES, defaultBranches, originDefaultRef };
