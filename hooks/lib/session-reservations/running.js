"use strict";
// Which live session already works on an issue or answers to a PM name (#3380), read from the session states once the
// reservation is gone. live: sid -> kindOf of hooks/lib/session-census.js.

const { refKey } = require("../issue-identity");
const { homeRepoFromOrigin } = require("../home-repo");
const { toWindowsPath } = require("../branch-diff");
const { nameOf, sameTag } = require("../../pm-session/schema");

const ORIGIN_TIMEOUT_MS = 2000;

// A waiting session stands for its issue like a workflow session; only the counts leave it out.
const standsAsWorkflow = (kind) => kind === "workflow" || kind === "waiting";

// refOfKey("owner/repo#N" | "#N") -> {repo, number}, both lower case strings.
function refOfKey(key) {
  const at = key.lastIndexOf("#");
  return { repo: key.slice(0, Math.max(at, 0)).toLowerCase(), number: key.slice(at + 1) };
}

const ownerKeys = (raw) => (raw && raw.pm_owner_records && typeof raw.pm_owner_records === "object" ? Object.keys(raw.pm_owner_records) : []);

// refsOf(sessionId, raw) -> the issues the session owns or lists in its intent.
function refsOf(sessionId, raw) {
  const { getClosesIssues } = require("../../workflow-state/session-facts");
  return [...ownerKeys(raw).map(refOfKey), ...getClosesIssues(sessionId).map((r) => ({ repo: String(r.repo || "").toLowerCase(), number: String(r.number) }))];
}

// homeOf(sessionId, cache) -> the repo of the session's cwd, or null when it cannot be told.
function homeOf(sessionId, cache) {
  const { getSessionRepoContext } = require("../../workflow-state/session-facts");
  const { readOriginUrl } = require("../../workflow-gate/gh-detect");
  const { cwd } = getSessionRepoContext(sessionId);
  if (!cwd) return null;
  if (!cache.has(cwd)) cache.set(cwd, homeRepoFromOrigin(readOriginUrl(toWindowsPath(cwd), { timeoutMs: ORIGIN_TIMEOUT_MS }).url));
  return cache.get(cwd);
}

// holds(sessionId, k, issueKeys, cache) -> true | false | null (cannot be told). git runs only when a number matches.
function holds(sessionId, k, issueKeys, cache) {
  try {
    let unsure = false;
    for (const ref of refsOf(sessionId, k.raw)) {
      if (ref.repo.includes("/")) {
        if (issueKeys.includes(refKey(ref))) return true;
        continue;
      }
      if (!issueKeys.some((key) => refOfKey(key).number === ref.number)) continue;
      const home = homeOf(sessionId, cache);
      if (!home) unsure = true;
      else if (issueKeys.includes(refKey(ref, home))) return true;
    }
    return unsure || k.corrupt ? null : false;
  } catch {
    return null;
  }
}

// firstMatch(live, test) -> {status: "running" | "unknown", sessionId} | null; a sure match outranks an unsure one.
function firstMatch(live, test) {
  let unsure = null;
  for (const [sessionId, k] of live) {
    const answer = test(sessionId, k);
    if (answer === true) return { status: "running", sessionId };
    if (answer === null && !unsure) unsure = { status: "unknown", sessionId };
  }
  return unsure;
}

// sessionHolding(issueKeys, live) -> firstMatch over the live workflow and waiting sessions that have one of the issues.
function sessionHolding(issueKeys, live) {
  const cache = new Map();
  return firstMatch(live, (sid, k) => standsAsWorkflow(k.kind) && holds(sid, k, issueKeys, cache));
}

// pmHolding(name, live) -> firstMatch over the live PM sessions of that name.
function pmHolding(name, live) {
  return firstMatch(live, (sid, k) => {
    if (k.corrupt) return null;
    return k.kind === "pm" && sameTag(nameOf(k.raw.pm), name);
  });
}

// ownedByLive(issueKey, live) -> whether a live workflow or waiting session owns the issue in pm_owner_records.
const ownedByLive = (issueKey, live) => [...live.values()]
  .some((k) => standsAsWorkflow(k.kind) && ownerKeys(k.raw).some((key) => key.toLowerCase() === issueKey));

module.exports = { refsOf, standsAsWorkflow,sessionHolding, pmHolding, ownedByLive };
