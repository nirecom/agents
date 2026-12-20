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

// The home of a cwd whose origin read failed with no earlier home to fall back on (#3283); never stored.
const HOME_UNRESOLVED = Symbol.for("agents.home-repo.unresolved");

// gitConfigState(cwd) -> {config, absent}: config is <git common dir>/config of the checkout holding cwd, found
// without spawning git, or null; absent is true only when config is null because cwd is surely outside git.
function gitConfigState(cwd) {
  try {
    const { commonDirByFs, checkoutAbsentByFs } = require("./main-worktree/fs-discovery");
    const common = commonDirByFs(cwd);
    if (common !== null) return { config: path.join(common, "config"), absent: false };
    return { config: null, absent: checkoutAbsentByFs(cwd) === true };
  } catch (_) {
    return { config: null, absent: false };
  }
}

// gitConfigOf(cwd) -> gitConfigState(cwd).config.
function gitConfigOf(cwd) {
  return gitConfigState(cwd).config;
}

const isHome = (h) => Boolean(h) && typeof h === "object" && !Array.isArray(h) && typeof h.cwd === "string"
  && typeof h.config === "string" && Number.isFinite(h.mtime_ms) && Number.isFinite(h.size)
  && (h.repo === null || typeof h.repo === "string");

// homeRepoCached(rec, cwd, readOrigin, given) -> the home repo of cwd, null (no origin), or HOME_UNRESOLVED; keeps
// rec.home. readOrigin() and given (another reader's result, which wins over the cache) are {url, failed}.
// A failed read falls back to the same cwd's rec.home, or is "no origin" when cwd is surely outside git.
function homeRepoCached(rec, cwd, readOrigin, given) {
  const { config, absent } = gitConfigState(cwd);
  let st = null;
  if (config) { try { st = fs.statSync(config); } catch (_) { st = null; } }
  const h = rec.home;
  if (given === undefined && st && isHome(h) && h.cwd === cwd && h.config === config && h.mtime_ms === st.mtimeMs && h.size === st.size) {
    return h.repo;
  }
  let r = given;
  if (r === undefined) { try { r = readOrigin(); } catch (_) { r = null; } }
  if (r && typeof r === "object" && r.failed !== true) {
    const repo = homeRepoFromOrigin(r.url);
    if (st) rec.home = { cwd, config, mtime_ms: st.mtimeMs, size: st.size, repo };
    else delete rec.home;
    return repo;
  }
  if (absent) {
    delete rec.home;
    return null;
  }
  return isHome(h) && h.cwd === cwd ? h.repo : HOME_UNRESOLVED;
}

module.exports = { HOME_UNRESOLVED, homeRepoFromOrigin, homeRepoCached, gitConfigState, gitConfigOf, isHome };
