"use strict";
// hooks/lib/presentation-receipt/match.js — the shape and the match of a presentation receipt
// (#2935 S5). A receipt carries the recordId of the presentation record it was formed from and the
// identity shown then ({contentSha} for a plan, {headSha} for the release's PR). A receipt without
// recordId or identity (written before #2935) is not well formed, so it reads as no receipt.

const path = require("path");
const { normalizeSlashes } = require("../path-match");

const nonEmpty = (s) => typeof s === "string" && s !== "";

function samePath(a, b) {
  if (!nonEmpty(a) || !nonEmpty(b)) return false;
  const norm = (p) => {
    const r = normalizeSlashes(path.resolve(p));
    return process.platform === "win32" ? r.toLowerCase() : r;
  };
  try { return norm(a) === norm(b); } catch (_) { return false; }
}

// A plan's link stands for it only as an http(s) URL, or as the plan's own local path; a PR's only as
// an http(s) URL (absPath is null).
function validLink(link, absPath) {
  if (!link || typeof link !== "object" || !nonEmpty(link.value)) return false;
  if (link.kind === "url") return /^https?:\/\//.test(link.value);
  if (link.kind === "path") return absPath !== null && samePath(link.value, absPath);
  return false;
}

// identityValue(identity) -> the one value an identity compares on, or "" when it holds none.
function identityValue(identity) {
  const i = identity && typeof identity === "object" ? identity : {};
  if (nonEmpty(i.contentSha)) return `content:${i.contentSha}`;
  if (nonEmpty(i.headSha)) return `head:${i.headSha.toLowerCase()}`;
  return "";
}

// wellFormed(r, isPlan) -> whether r is a receipt of the current schema for a plan (isPlan) or PR key.
function wellFormed(r, isPlan) {
  if (!r || typeof r !== "object" || Array.isArray(r)) return false;
  if (!nonEmpty(r.recordId) || !identityValue(r.identity)) return false;
  if (typeof r.anchorUuid !== "string" || !nonEmpty(r.writtenAt)) return false;
  if (!isPlan) return validLink(r.link, null);
  return nonEmpty(r.absPath) && validLink(r.link, r.absPath);
}

// matchReceipt(receipt, {absPath?, link?, identity}) -> {ok:true} | {ok:false, cause}. A plan receipt
// (absPath set) is matched on path, link and content; a PR receipt on its head SHA only, whose
// mismatch is the cause "content" as for a plan. current.contentSha is read as {contentSha}.
function matchReceipt(receipt, current) {
  const r = receipt || {};
  const c = current || {};
  const identity = c.identity || (nonEmpty(c.contentSha) ? { contentSha: c.contentSha } : null);
  if (nonEmpty(r.absPath)) {
    if (!samePath(r.absPath, c.absPath)) return { ok: false, cause: "path" };
    const rl = r.link || {};
    const cl = c.link || {};
    if (rl.kind !== cl.kind || rl.value !== cl.value) return { ok: false, cause: "link" };
  }
  const want = identityValue(r.identity);
  if (!want || want !== identityValue(identity)) return { ok: false, cause: "content" };
  return { ok: true };
}

module.exports = { samePath, validLink, identityValue, wellFormed, matchReceipt };
