"use strict";

// #2256 S2-e / #3170 S1 — the input key SSOT: the code side (./diff-fingerprint/code-blob) and the
// plan side (./diff-fingerprint/artifact-key). Every key is `n1:` + a full 64-hex sha256; nothing
// here ever slices a digest.

const crypto = require("crypto");
const { computeInputVersion } = require("./diff-fingerprint/code-blob");
const { KEY_VERSION_PREFIX, artifactPresence, ownedArtifactPath, digestArtifacts } = require("./diff-fingerprint/artifact-key");

const ARTIFACT_NAMES = ["intent", "outline", "detail"];

// Digest over the named plan artifacts, in the order the caller listed them.
// null when any named artifact is missing or unreadable. computeFreshnessKey tells
// the two apart; single-key callers already treat null as unsettled.
function computeArtifactKey(plansDir, sessionId, artifactNames) {
  return digestArtifacts(plansDir, sessionId, artifactNames).key;
}

// Code side + plan side in one key. Any null component collapses the whole key.
function computeFreshnessKey(cwd, plansDir, sessionId) {
  const inputVersion = computeInputVersion(cwd);
  const artifactKeys = {};
  const unreadable = [];
  for (const name of ARTIFACT_NAMES) {
    const d = digestArtifacts(plansDir, sessionId, [name]);
    artifactKeys[name] = d.key;
    unreadable.push(...d.unreadable);
  }
  // An unreadable artifact is not an absent one: never let null === null certify it.
  if (unreadable.length > 0) {
    return { input_version: inputVersion, artifact_keys: null, freshness_key: null, unreadable_artifacts: unreadable };
  }
  const parts = [inputVersion].concat(ARTIFACT_NAMES.map((n) => artifactKeys[n]));
  if (parts.some((p) => typeof p !== "string" || p.length === 0)) {
    return { input_version: inputVersion, artifact_keys: artifactKeys, freshness_key: null };
  }
  // Single quotes: digest-format.sh pins this literal at the source level.
  const hash = crypto.createHash('sha256');
  for (const p of parts) {
    hash.update(p);
    hash.update("\0");
  }
  return { input_version: inputVersion, artifact_keys: artifactKeys, freshness_key: KEY_VERSION_PREFIX + hash.digest("hex") };
}

module.exports = {
  ARTIFACT_NAMES,
  artifactPresence,
  ownedArtifactPath,
  computeInputVersion,
  computeArtifactKey,
  computeFreshnessKey,
};
