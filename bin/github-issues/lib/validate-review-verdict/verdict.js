"use strict";
// validate-review-verdict/verdict.js — does the reviewer's answer hold against the survey artifact?

const path = require("path");
const { extractJsonObjects } = require(path.join(__dirname, "..", "..", "..", "lib", "last-json-object.js"));
const { VERDICTS, REVIEW_SEVERITIES, SAME_FIX_BY_VERDICT, REASON_MAX, MAKE_PARENT_MIN_CHILDREN } = require("./constants");
const { numberSets } = require("./candidates");
const { validateArtifact } = require("./artifact");

const SENTINEL = "FINAL_VERDICT_JSON:";
const BULK = "bulk-sub-of";
const OBJECTION = "objection";

const no = (reason) => ({ ok: false, reason });
const isIntArray = (v) => Array.isArray(v) && v.every((n) => Number.isInteger(n));
const hasDuplicates = (a) => new Set(a).size !== a.length;

// readAnswer(rawText) → { ok, reason, answer }. Everything before the LAST sentinel is working-out, not
// the answer; without one the whole text is scanned. Two objects mean the reviewer never settled on one.
function readAnswer(rawText) {
  const at = typeof rawText === "string" ? rawText.lastIndexOf(SENTINEL) : -1;
  const scanText = at !== -1 ? rawText.slice(at + SENTINEL.length) : rawText;
  const objs = extractJsonObjects(scanText);
  // "No JSON at all" and a truncated answer are different things to chase, so the reasons differ.
  if (objs.length === 0) {
    return no(scanText && scanText.indexOf("{") !== -1
      ? "review output contained an incomplete or unparseable JSON object"
      : "review output contained no parseable JSON object");
  }
  if (objs.length > 1) return no("review output contained " + objs.length + " JSON objects (expected exactly 1)");
  return { ok: true, reason: "", answer: objs[0] };
}

// Each verdict owns exactly one non-empty number field; an extra one is a verdict the caller cannot act on.
// Returns the reason the shape is refused, or null.
function shapeError(artifact, { verdict, target, children, related }) {
  const { candidates, parents, byNumber } = numberSets(artifact);
  const inCand = (n) => candidates.has(n);
  // IC-C3: only a candidate whose relations were resolved AND that has no parent may be aggregated.
  const isOrphan = (n) => {
    const c = byNumber.get(n);
    return !!c && c.relation_status === "resolved" && c.parent_number === null;
  };
  switch (verdict) {
    case "none":
      if (target !== null) return "none: target must be null";
      if (children.length || related.length) return "none: children and related must be empty";
      return null;
    case "reopen":
      if (!Number.isInteger(target) || !inCand(target)) return "reopen: target must be one of the surveyed candidates";
      if (children.length || related.length) return "reopen: children and related must be empty";
      return null;
    case "sub-of":
      if (!Number.isInteger(target) || !(inCand(target) || parents.has(target))) {
        return "sub-of: target must be a surveyed candidate or one of their parents";
      }
      if (children.length || related.length) return "sub-of: children and related must be empty";
      return null;
    case "make-parent":
      if (target !== null) return "make-parent: target must be null";
      if (children.length < MAKE_PARENT_MIN_CHILDREN) {
        return "make-parent: children must name at least " + MAKE_PARENT_MIN_CHILDREN + " candidates";
      }
      if (hasDuplicates(children)) return "make-parent: children contains duplicates";
      if (!children.every(inCand)) return "make-parent: children must all be surveyed candidates";
      if (!children.every(isOrphan)) return "make-parent: children must all be resolved candidates with no parent";
      if (related.length) return "make-parent: related must be empty";
      return null;
    case "sibling":
      if (target !== null) return "sibling: target must be null";
      if (related.length === 0) return "sibling: related must be non-empty";
      if (hasDuplicates(related)) return "sibling: related contains duplicates";
      if (!related.every(inCand)) return "sibling: related must all be surveyed candidates";
      if (children.length) return "sibling: children must be empty";
      return null;
    case "fix-in-session":
      // Hands the proposal back to the session whose PR closes the target issue.
      if (!Number.isInteger(target) || !byNumber.has(target) || byNumber.get(target).closes_session !== true) {
        return "fix-in-session: target must be a surveyed candidate with closes_session true";
      }
      if (children.length || related.length) return "fix-in-session: children and related must be empty";
      return null;
    default:
      return "unknown verdict";
  }
}

// A bulk route names its parent before any review, so the reviewer only accepts that parent or objects to it.
// Returns the reason the answer is refused, or null.
function bulkError(artifact, { verdict, target, children, related }) {
  if (children.length || related.length) return verdict + ": children and related must be empty";
  if (verdict === OBJECTION) return target === null ? null : "objection: target must be null";
  return Number.isInteger(target) && target === artifact.target ? null : "bulk-sub-of: target must be the parent of the bulk filing";
}

// validateAnswer(artifact, answer) → { ok, reason, review }; the artifact is already validated.
// An accepted objection is recorded as the survey's verdict with `objection: true`, so readers meet no new verdict word.
function validateAnswer(artifact, r) {
  const isBulk = artifact.verdict === BULK;
  const verdict = r.verdict;
  const allowed = isBulk ? [BULK, OBJECTION] : VERDICTS;
  // The value stays out of the reason: it is free text an issue body may have planted, and the reason is printed.
  if (typeof verdict !== "string" || allowed.indexOf(verdict) === -1) {
    return no(isBulk ? "verdict outside the bulk review grammar" : "unknown verdict");
  }
  if (typeof r.reason !== "string" || r.reason.trim().length === 0) return no("reason is missing or empty");
  if (r.reason.length > REASON_MAX) return no("reason exceeds " + REASON_MAX + " characters");
  // REQUIRED and strictly boolean: a stringified "false" is truthy and would flip the gate the wrong way.
  if (typeof r.worth_filing !== "boolean") return no("worth_filing must be a boolean");
  if (typeof r.same_fix !== "boolean") return no("same_fix must be a boolean");

  const target = r.target === undefined ? null : r.target;
  const children = r.children === undefined ? [] : r.children;
  const related = r.related === undefined ? [] : r.related;
  if (!isIntArray(children)) return no("children must be an array of integers");
  if (!isIntArray(related)) return no("related must be an array of integers");
  if (target !== null && !Number.isInteger(target)) return no("target must be an integer or null");

  const wrong = (isBulk ? bulkError : shapeError)(artifact, { verdict, target, children, related });
  if (wrong) return no(wrong);
  // A reviewer whose verdict and whose "one fix covers both" answer disagree has drifted from the cascade.
  const sameFix = SAME_FIX_BY_VERDICT[isBulk ? BULK : verdict];
  if (r.same_fix !== sameFix) {
    return no("same_fix must be " + JSON.stringify(sameFix) + " for verdict " + verdict + " (got: " + JSON.stringify(r.same_fix) + ")");
  }

  const review = { verdict: isBulk ? BULK : verdict, target, children, related, reason: r.reason, worth_filing: r.worth_filing, same_fix: r.same_fix };
  if (verdict === OBJECTION) review.objection = true;
  // #2019: optional here. An out-of-vocabulary value is dropped; bin/finding-filing-gate reads a missing
  // severity as "reviewer unavailable".
  if (typeof r.severity === "string" && REVIEW_SEVERITIES.indexOf(r.severity.toUpperCase()) !== -1) review.severity = r.severity;
  return { ok: true, reason: "", review };
}

// validate(artifact, rawText) → { ok, reason, review }. The artifact is checked FIRST: without a
// trustworthy allowlist there is nothing to validate the review against.
function validate(artifact, rawText) {
  const art = validateArtifact(artifact);
  if (!art.ok) return no(art.reason);
  const read = readAnswer(rawText);
  return read.ok ? validateAnswer(artifact, read.answer) : no(read.reason);
}

module.exports = { readAnswer, validateAnswer, validate };
