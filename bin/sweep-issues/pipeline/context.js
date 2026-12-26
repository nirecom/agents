"use strict";
// What every subcommand of pipeline.js shares (#2708): its errors, its store, and the output lines.
// ctx = {repo, repoRoot, session, storeDir, options, number, io}; the paths are absolute with `/`.

const candidateStore = require("../candidate-store");
const { recheckCandidate } = require("../recheck");
const { CATEGORY_OPERATIONS } = require("../verify-evidence");

// Exit 2, exit 1, and exit 1 with `ACTION=done` `REASON=store-broken`.
class UsageError extends Error {}
class Failure extends Error {}
class StoreBroken extends Failure {}

const slashed = (file) => file.replace(/\\/g, "/");
const oneLine = (text) => String(text).replace(/\s+/g, " ").trim();
const print = (line) => console.log(line);
const warn = (line) => console.error(line);

// Returns a refusal to the caller; only a store that cannot be used at all ends the run.
function must(result) {
  if (result.ok) return result;
  if (result.reason === "lock-timeout") throw new Failure("store lock timeout");
  if (result.reason === "broken") throw new StoreBroken(`the candidate store is broken: ${slashed(result.file)}; nothing was changed, \`pipeline.js repair\` sets the file aside`);
  return result;
}

const openStore = ({ storeDir, repo, session, io }, { dryRun = false } = {}) => must(candidateStore.openStore({ storeDir, repo, session, dryRun }, io));

// A list that could not be read makes every candidate look excluded, so the run stops instead.
function requireExclusions(exclusions) {
  if (!exclusions.ok) throw new Failure(`the issues in progress could not be determined: ${exclusions.reason}`);
  return exclusions;
}

function recheck({ repo, repoRoot, io }, candidate, { phase, checkout, exclusions }) {
  if (CATEGORY_OPERATIONS[candidate.category] !== candidate.operation) {
    return { result: "stale", reason: "operation-mismatch", parent: null, post: null, userBlock: false };
  }
  return recheckCandidate(candidate, { repo, repoRoot, phase, checkout, exclusions }, io);
}

module.exports = { UsageError, Failure, StoreBroken, slashed, oneLine, print, warn, must, openStore, requireExclusions, recheck };
