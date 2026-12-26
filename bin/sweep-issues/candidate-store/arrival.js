"use strict";
// What a new result does to the stored candidate of its issue (#2708). Pure functions; the caller has
// already ruled out a moved revision and a candidate that is being executed.

const { isDeepStrictEqual } = require("node:util");

// What the store itself adds to a candidate, or a run leaves on it.
const STORE_KEYS = ["schema_version", "state", "created_at", "owner", "declined_at", "execution", "last_failure", "approved_parent"];
const APPROVED_CONTENT = ["operation", "evidence", "comment", "fingerprint", "merge_into"];

const without = (candidate, keys) => Object.fromEntries(Object.entries(candidate).filter(([key]) => !keys.includes(key)));
const sameContent = (a, b) => isDeepStrictEqual(without(a, STORE_KEYS), without(b, STORE_KEYS));
const sameApproval = (a, b) => APPROVED_CONTENT.every((key) => isDeepStrictEqual(a[key] ?? null, b[key] ?? null));

const CHECKED_EVIDENCE = [
  { group: "prs", id: "number", values: ["state"] },
  { group: "issues", id: "number", values: ["state"] },
  { group: "children", id: "number", values: ["state"] },
  { group: "files", id: "path", values: ["hash"] },
  { group: "tests", id: "path", values: ["hash"] },
  { group: "paths", id: "path", values: ["state", "target"] },
];
const DATED_EVIDENCE = ["prs", "issues", "commits"];

const items = (candidate, group) => candidate.evidence?.[group] || [];

// A piece of evidence that only one side cites says nothing: another subagent may pick other files.
function sharedEvidenceChanged(stored, arriving) {
  const target = stored.merge_into;
  if (target && arriving.merge_into?.number === target.number && arriving.merge_into.hash !== target.hash) return true;
  return CHECKED_EVIDENCE.some(({ group, id, values }) => items(stored, group).some((old) => {
    const now = items(arriving, group).find((item) => item[id] === old[id]);
    return now !== undefined && values.some((key) => (now[key] ?? null) !== (old[key] ?? null));
  }));
}

function declineStands(stored, arriving) {
  if (stored.fingerprint !== arriving.fingerprint || sharedEvidenceChanged(stored, arriving)) return false;
  const declinedAt = Date.parse(stored.declined_at);
  return !DATED_EVIDENCE.some((group) => items(arriving, group).some((item) => Date.parse(item.at) > declinedAt));
}

function onCandidate(stored, arriving) {
  if (!stored) return "created";
  const machineVerdictStays = stored.source === "tier-1" && arriving.source !== "tier-1";
  const keeps = {
    pending: () => machineVerdictStays || sameContent(stored, arriving),
    approved: () => sameApproval(stored, arriving),
    declined: () => declineStands(stored, arriving),
  };
  return keeps[stored.state]() ? "kept" : "replaced";
}

// `fingerprint` is the issue as the survey read it; a "valid" result carries no candidate to compare.
function onValid(stored, { currentMain, fingerprint }) {
  if (!stored || !currentMain) return "kept";
  if (stored.state === "pending") return stored.source === "tier-1" ? "kept" : "deleted";
  if (stored.state === "declined") return stored.fingerprint === fingerprint ? "kept" : "deleted";
  return "kept";
}

module.exports = { onCandidate, onValid };
