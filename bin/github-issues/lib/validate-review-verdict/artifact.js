"use strict";
// validate-review-verdict/artifact.js — is the survey artifact fit to be the source of the allowlists?

const {
  ARTIFACT_VERDICTS, RELATION_STATUSES, ISSUE_STATES, SCHEMA_VERSION, SAME_FIX_BY_VERDICT, CANDIDATE_MAX,
} = require("./constants");

// The survey artifact is written by an LLM worker and is the only source of the allowlists, so a
// malformed one is rejected outright; nothing is coerced, and nothing narrows an allowlist silently.
// A reason never quotes a free-text value: that worker read issue bodies, and the reason is printed.
// With reviewerFound, candidates may carry `reviewer_found: true` (facts.js adds them, #3342); a survey never may.
function validateArtifact(a, { reviewerFound = false } = {}) {
  if (!a || typeof a !== "object" || Array.isArray(a)) {
    return { ok: false, reason: "survey artifact is not a JSON object" };
  }
  if (a.schema_version !== SCHEMA_VERSION) {
    return { ok: false, reason: "survey artifact schema_version must be " + SCHEMA_VERSION };
  }
  if (typeof a.verdict !== "string" || ARTIFACT_VERDICTS.indexOf(a.verdict) === -1) {
    return { ok: false, reason: "survey artifact verdict is not a known verdict" };
  }
  // REQUIRED and strictly boolean, checked here so a bulk-sub-of artifact with the
  // wrong value is rejected FOR same_fix rather than swallowed by the grammar fold.
  if (typeof a.same_fix !== "boolean") {
    return { ok: false, reason: "survey artifact same_fix must be a boolean" };
  }
  if (a.same_fix !== SAME_FIX_BY_VERDICT[a.verdict]) {
    return { ok: false, reason: "survey artifact same_fix must be " + JSON.stringify(SAME_FIX_BY_VERDICT[a.verdict]) + " for verdict " + a.verdict + " (got: " + JSON.stringify(a.same_fix) + ")" };
  }
  if (!Array.isArray(a.candidates)) {
    return { ok: false, reason: "survey artifact candidates must be an array" };
  }
  // The closes_issues issues (#3145) and the reviewer's finds ride outside the search cap, so only search candidates count.
  const searchCount = a.candidates.filter((c) => !c || (c.closes_session !== true && c.reviewer_found !== true)).length;
  if (searchCount > CANDIDATE_MAX) {
    return { ok: false, reason: "survey artifact carries " + searchCount + " search candidates (ceiling is " + CANDIDATE_MAX + ")" };
  }
  const seen = new Set();
  for (const c of a.candidates) {
    if (!c || typeof c !== "object" || Array.isArray(c)) {
      return { ok: false, reason: "survey artifact has a candidate that is not an object" };
    }
    if (!Number.isInteger(c.number) || c.number < 1) {
      return { ok: false, reason: "candidate number must be a positive integer" };
    }
    // Duplicates make the allowlist ambiguous: two entries, one number, different relations.
    if (seen.has(c.number)) {
      return { ok: false, reason: "survey artifact lists candidate #" + c.number + " more than once" };
    }
    seen.add(c.number);
    if (typeof c.title !== "string") return { ok: false, reason: "candidate #" + c.number + ": title must be a string" };
    // `gh issue view --json state` returns the value uppercased, so the casing is normalized; the
    // typeof guard runs first, so a non-string state is rejected, never coerced.
    if (typeof c.state !== "string" || ISSUE_STATES.indexOf(c.state.toLowerCase()) === -1) {
      return { ok: false, reason: "candidate #" + c.number + ": state must be open or closed" };
    }
    if (typeof c.body !== "string") return { ok: false, reason: "candidate #" + c.number + ": body must be a string" };
    if (!Array.isArray(c.labels)) return { ok: false, reason: "candidate #" + c.number + ": labels must be an array" };
    if (RELATION_STATUSES.indexOf(c.relation_status) === -1) {
      return { ok: false, reason: "candidate #" + c.number + ": relation_status must be resolved or unresolved" };
    }
    if (c.parent_number !== null && (!Number.isInteger(c.parent_number) || c.parent_number < 1)) {
      return { ok: false, reason: "candidate #" + c.number + ": parent_number must be null or a positive integer" };
    }
    if (typeof c.parent_is_meta !== "boolean") return { ok: false, reason: "candidate #" + c.number + ": parent_is_meta must be a boolean" };
    if (typeof c.has_sub_issues !== "boolean") return { ok: false, reason: "candidate #" + c.number + ": has_sub_issues must be a boolean" };
    if (c.closes_session !== undefined && typeof c.closes_session !== "boolean") {
      return { ok: false, reason: "candidate #" + c.number + ": closes_session must be a boolean when present" };
    }
    if ("reviewer_found" in c && !(reviewerFound && c.reviewer_found === true)) {
      return { ok: false, reason: "candidate #" + c.number + ": a survey artifact must not carry reviewer_found" };
    }
    // `unresolved` means the relation lookup did not answer, so parent facts that arrive anyway are
    // self-contradictory: the "unknown treated as known" the cascade forbids.
    if (c.relation_status === "unresolved" && (c.parent_number !== null || c.parent_is_meta === true)) {
      return { ok: false, reason: "candidate #" + c.number + ": relation_status is unresolved but parent data is present" };
    }
  }
  return { ok: true, reason: "" };
}

module.exports = { validateArtifact };
