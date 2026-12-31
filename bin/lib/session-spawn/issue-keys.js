"use strict";
// issueKeys(refs, mainWorktree, {timeoutMs}?) -> ["owner/repo#N", ...] in lower case (#3380): the keys the reservation
// compares. #N belongs to the origin of the worktree the session starts in. Throws an Error with code
// "repo-unresolved" when a ref's repo cannot be told, since a bare #N would match the same number of another repo.

const { readOriginUrl } = require("../../../hooks/workflow-gate/gh-detect");
const { homeRepoFromOrigin } = require("../../../hooks/lib/home-repo");
const { normalizeRef } = require("../../../hooks/pm-session/writer-common");
const { refKey } = require("../../../hooks/lib/issue-identity");

const ORIGIN_TIMEOUT_MS = 2000;

function issueKeys(refs, mainWorktree, { timeoutMs = ORIGIN_TIMEOUT_MS } = {}) {
  if (refs.length === 0) return [];
  const needsHome = refs.some((r) => !r.repo || !r.repo.includes("/"));
  const { url } = needsHome ? readOriginUrl(mainWorktree, { timeoutMs }) : { url: null };
  const home = (url && homeRepoFromOrigin(url)) || "";
  try {
    return [...new Set(refs.map((r) => refKey(normalizeRef(r, home))))];
  } catch (e) {
    throw Object.assign(new Error(e.message), { code: "repo-unresolved" });
  }
}

module.exports = { issueKeys };
