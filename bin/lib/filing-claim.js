"use strict";
// bin/lib/filing-claim.js — reads the finding a filing dialog and G0 are about from its survey artifact
// (#3329). Both must see the same title: its key is what the user's approval covers.

const fs = require("fs");
const { toWindowsPath } = require("../../hooks/lib/branch-diff");

const isObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

// readJson(file) -> {raw, json}; throws when the file cannot be read or parsed.
function readJson(file) {
  const raw = fs.readFileSync(toWindowsPath(file));
  return { raw, json: JSON.parse(raw.toString("utf8")) };
}

// The claim's field: top level first, then under `proposal`.
function claimField(claim, name) {
  if (claim[name] !== undefined) return claim[name];
  return isObj(claim.proposal) ? claim.proposal[name] : undefined;
}

// The first title that is not blank, as written, or "".
function claimTitle(claim) {
  if (!isObj(claim)) return "";
  const found = [claim.title, isObj(claim.proposal) ? claim.proposal.title : ""].find((t) => typeof t === "string" && t.trim() !== "");
  return found || "";
}

// readFinal(file) -> the reviewed artifact, or null when it is missing or broken.
function readFinal(file) {
  try {
    const { json } = readJson(file);
    return isObj(json) ? json : null;
  } catch (_e) {
    return null;
  }
}

// The survey artifact the review names, when that file exists; G0 reads the claim from it too.
function reviewedClaimPath(final) {
  const p = final && isObj(final.review) && typeof final.review.artifact_path === "string" ? final.review.artifact_path : "";
  return p !== "" && fs.existsSync(toWindowsPath(p)) ? p : null;
}

module.exports = { isObj, readJson, claimField, claimTitle, readFinal, reviewedClaimPath };
