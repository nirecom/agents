"use strict";
// The home repo of an origin URL (#3026): GitHub's owner/repo first, then any forge's project path (a GitLab
// nested group keeps its whole namespace). refDisplay shows `#N` for refs in this repo.
// homeRepoCached keeps it in a record as {cwd, config, mtime_ms, size, repo}: `git remote set-url` rewrites the
// repo's common config file, so one stat of that file tells whether the origin may have changed.

const fs = require("fs");
const path = require("path");
const { parseOriginOwnerRepo, extractProjectPath } = require("./parse-remote-url");
const { normalizeHome } = require("./issue-identity");

// homeRepoFromOrigin(url) -> "owner/repo" or "g/sub/repo", or null when the URL names no project.
function homeRepoFromOrigin(url) {
  if (typeof url !== "string" || url.trim() === "") return null;
  try {
    const gh = parseOriginOwnerRepo(url);
    const repo = gh && gh.ok ? gh.ownerRepo : extractProjectPath(url);
    return normalizeHome(repo) || null;
  } catch (_) {
    return null;
  }
}

// gitConfigOf(cwd) -> <git common dir>/config of the checkout holding cwd, found without spawning git; or null.
function gitConfigOf(cwd) {
  try {
    const { commonDirByFs } = require("./main-worktree/fs-discovery");
    const common = commonDirByFs(cwd);
    return common === null ? null : path.join(common, "config");
  } catch (_) {
    return null;
  }
}

const isHome = (h) => Boolean(h) && typeof h === "object" && !Array.isArray(h) && typeof h.cwd === "string"
  && typeof h.config === "string" && Number.isFinite(h.mtime_ms) && Number.isFinite(h.size)
  && (h.repo === null || typeof h.repo === "string");

// homeRepoCached(rec, cwd, readOrigin, given) -> the home repo of cwd, or null; keeps rec.home. given (the
// origin URL another reader already took, null included) wins over the cache; readOrigin() runs only on a miss.
function homeRepoCached(rec, cwd, readOrigin, given) {
  const config = gitConfigOf(cwd);
  let st = null;
  if (config) { try { st = fs.statSync(config); } catch (_) { st = null; } }
  const h = rec.home;
  if (given === undefined && st && isHome(h) && h.cwd === cwd && h.config === config && h.mtime_ms === st.mtimeMs && h.size === st.size) {
    return h.repo;
  }
  let url = given;
  if (url === undefined) { try { url = readOrigin(); } catch (_) { url = null; } }
  const repo = homeRepoFromOrigin(url);
  if (st && typeof url === "string") rec.home = { cwd, config, mtime_ms: st.mtimeMs, size: st.size, repo };
  else delete rec.home;
  return repo;
}

module.exports = { homeRepoFromOrigin, homeRepoCached, gitConfigOf, isHome };
