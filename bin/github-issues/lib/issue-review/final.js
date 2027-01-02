"use strict";
// bin/github-issues/lib/issue-review/final.js — from a reviewer's answer to the final artifact (#3342).
// The top level always keeps the survey's verdict; the reviewer's side lives in review{}. Every failure
// folds to `invalid`, and the artifact is written then too: it is what the user's unreviewed approval names.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const V = require("../validate-review-verdict");
const { findFacts } = require("./facts");

const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");
const no = (reason) => ({ ok: false, reason });
const orNull = (v) => (v === undefined ? null : v);

function readReply(file) {
  if (!file) return no("no reviewer answered");
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return no("the reviewer wrote no answer");
  }
  return V.readAnswer(text);
}

const knownSeverity = (v) => typeof v === "string" && V.REVIEW_SEVERITIES.includes(v.toUpperCase());

// judge(artifact, {requestId, reply}) -> {ok, reason, review, found}. The survey is checked alone first, so a
// mark of its own can never pass for an issue that facts.js confirmed.
function judge(artifact, { requestId, reply }) {
  const art = V.validateArtifact(artifact);
  if (!art.ok) return art;
  const read = readReply(reply);
  if (!read.ok) return read;
  const { answer } = read;
  if (!requestId || answer.request_id !== requestId) return no("the answer does not carry the request_id of this review");
  if (!knownSeverity(answer.severity)) return no("severity is missing or outside its vocabulary");
  const facts = findFacts(artifact, answer);
  if (!facts.ok) return facts;
  const merged = { ...artifact, candidates: [...artifact.candidates, ...facts.found] };
  const whole = V.validateArtifact(merged, { reviewerFound: true });
  return whole.ok ? { ...V.validateAnswer(merged, answer), found: facts.found } : whole;
}

const surveySide = (a) => ({
  verdict: orNull(a.verdict), target: orNull(a.target), children: Array.isArray(a.children) ? a.children : [], related: Array.isArray(a.related) ? a.related : [],
  reason: typeof a.reason === "string" ? a.reason : "", same_fix: typeof a.same_fix === "boolean" ? a.same_fix : null,
});

// The bodies, labels and proposal of an artifact stay out of the final one: the main conversation reads it.
const slim = (c) => ({ number: c.number, title: c.title, state: c.state, relation_status: c.relation_status, parent_number: orNull(c.parent_number),
  parent_is_meta: c.parent_is_meta === true, has_sub_issues: c.has_sub_issues === true });

function filingContent(artifact, { bodyFile, manifest }) {
  const none = { title_sha256: null, body_sha256: null, manifest_sha256: null, manifest_rows: null };
  if (manifest) {
    const bytes = fs.readFileSync(manifest);
    return { ...none, manifest_sha256: sha256(bytes), manifest_rows: bytes.toString("utf8").split(/\r?\n/).filter((l) => l.trim()).length };
  }
  const title = artifact.proposal && artifact.proposal.title;
  return { ...none, title_sha256: typeof title === "string" ? sha256(title) : null, body_sha256: bodyFile ? sha256(fs.readFileSync(bodyFile)) : null };
}

const NO_REVIEW = { verdict: null, target: null, children: null, related: null, reason: "", worth_filing: null, same_fix: null };
const KEPT = ["verdict", "target", "children"];

// settle(opts) -> {status, reason}; opts: artifact, out, requestId, reply, bodyFile, manifest, reviewer.
function settle(opts) {
  const bytes = fs.readFileSync(opts.artifact);
  const artifact = JSON.parse(bytes.toString("utf8"));
  if (!artifact || typeof artifact !== "object" || Array.isArray(artifact)) throw new Error("the survey artifact is not a JSON object");
  const judged = judge(artifact, opts);
  const survey = surveySide(artifact);
  const isSame = judged.ok && !judged.review.objection && KEPT.every((k) => JSON.stringify(judged.review[k]) === JSON.stringify(survey[k]));
  const status = judged.ok ? (isSame ? "upheld" : "disputed") : "invalid";
  const reason = judged.ok ? `the reviewer ${isSame ? "upheld" : "disputed"} the survey verdict` : judged.reason;
  const kept = { ...artifact };
  delete kept.proposal;
  const surveyed = (Array.isArray(artifact.candidates) ? artifact.candidates : []).filter((c) => c && typeof c === "object");
  const out = {
    ...kept, ...survey,
    candidates: [...surveyed.map((c) => ({ ...slim(c), closes_session: c.closes_session === true })), ...(judged.found || []).map((c) => ({ ...slim(c), reviewer_found: true }))],
    survey,
    // bin/finding-filing-gate trusts the severity only for the survey bytes judged, found through artifact_path (#2019).
    review: { status, detail: reason, ...(judged.ok ? judged.review : NO_REVIEW), proposal_sha256: sha256(bytes), artifact_path: path.resolve(opts.artifact), reviewer: opts.reviewer },
    filing_content: filingContent(artifact, opts),
  };
  fs.writeFileSync(opts.out, `${JSON.stringify(out, null, 2)}\n`);
  return { status, reason };
}

module.exports = { settle };
