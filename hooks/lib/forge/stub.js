"use strict";

// No-op forge descriptors (#2307). A codehost/tracker that has no real handler
// resolves here instead of silently reusing GitHub's — the security invariant is
// "no fallback". Each method's return value is the fail-safe for its axis.
const codehostStub = {
  isPrivateRepo(_remoteUrl) { return false; },
  shouldScanAsPublicTarget(_ownerRepo) { return true; },
  listPrivateRepoNames() { return []; },
  prStateForBranch(_repoDir) { return "UNKNOWN"; },
  prForBranch(_repoDir) { return { state: "UNKNOWN", number: "" }; },
  // UNKNOWN with headSha null: no forge, no PR head to compare (#2935).
  mergeStateForBranch(_repoDir) { return require("./merge-state").unknownMergeState("no forge handler for the origin host"); },
  hasOpenPrForBranch(_repoDir) { return true; },
  repoVisibility(_remoteUrl) { return null; },
  // No forge, no PR: the test debt audit reports "no PR means" (#2488).
  createPullRequest(_repoDir, _req, _opts) { return null; },
  openPullRequestForBranch(_repoDir, _branch, _opts) { return null; },
  // An error, never "no PR": a disclosure nobody could check must not pass (#3229).
  pullRequestBodyForBranch(_repoDir, _opts) { return { error: "no forge handler for the origin host" }; },
  updatePullRequestBody(_repoDir, _number, _body, _opts) { return { error: "no forge handler for the origin host" }; },
  // No forge, no HTTPS rewrite: the test debt audit's git uses origin as it is (#2488).
  gitHttpsAccess(_remoteUrl, _settings) { return null; },
};

const trackerStub = {
  isForgeScanTarget(_command) { return false; },
  vocabularyFor(_argv) { return { longValue: new Set(), longBool: new Set(), shortValue: new Set(), shortBool: new Set() }; },
  issueTitle(_remoteUrl, _ref, _opts) { return null; },
  issueBody(_remoteUrl, _ref, _opts) { return null; },
};

module.exports = { codehostStub, trackerStub };
