"use strict";
// hooks/lib/issue-create-artifact.js — the reviewed final artifact of /issue-create and its
// one-shot claim, shared by hooks/enforce-issue-create.js (peek only) and the filing scripts
// (through bin/github-issues/issue-create-claim). The claim key is the sha256 of the file bytes.
// Lifecycle: claim -> active; finish -> released when no attempt was recorded, else spent.
// Design: docs/architecture/issue-create-dispatch.md.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { toWindowsPath } = require("./branch-diff");
const { getStateRoot } = require("../workflow-state/state-io/state-root");

const SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const REVIEWED = new Set(["upheld", "disputed"]);

function claimsDir() {
  return path.join(getStateRoot(), "issue-create-claims");
}

function fileOf(sha, ext) {
  if (typeof sha !== "string" || !SHA_RE.test(sha)) throw new Error(`invalid claim sha: ${JSON.stringify(sha)}`);
  return path.join(claimsDir(), `${sha}${ext}`);
}

function readArtifact(p) {
  let bytes;
  try { bytes = fs.readFileSync(toWindowsPath(String(p || ""))); } catch (_) { return { reason: "artifact-unreadable" }; }
  let doc;
  try { doc = JSON.parse(bytes.toString("utf8")); } catch (_) { return { reason: "artifact-not-json" }; }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return { reason: "artifact-not-json" };
  return { bytes, doc };
}

function slugOf(doc) {
  const v = doc && doc.target_repo;
  return typeof v === "string" && SLUG_RE.test(v) ? v : null;
}

function validateFinalArtifact(p) {
  const r = readArtifact(p);
  if (!r.doc) return { ok: false, reason: r.reason };
  const review = r.doc.review;
  if (!review || typeof review !== "object" || Array.isArray(review)) return { ok: false, reason: "review-missing" };
  if (!REVIEWED.has(review.status)) return { ok: false, reason: `review-status-${String(review.status)}` };
  if (r.doc.target_repo === undefined) return { ok: false, reason: "target-repo-missing" };
  const targetRepo = slugOf(r.doc);
  if (!targetRepo) return { ok: false, reason: "target-repo-not-owner-repo" };
  const sha = crypto.createHash("sha256").update(r.bytes).digest("hex");
  return { ok: true, reason: "", sha, targetRepo };
}

function readTargetRepo(p) {
  const r = readArtifact(p);
  return r.doc ? slugOf(r.doc) : null;
}

function peek(sha) {
  let raw;
  try { raw = fs.readFileSync(fileOf(sha, ".json"), "utf8"); } catch (e) {
    return e && e.code === "ENOENT" ? "unclaimed" : "active";
  }
  try { return JSON.parse(raw).state === "spent" ? "spent" : "active"; } catch (_) { return "active"; }
}

function claim(sha) {
  const file = fileOf(sha, ".json");
  let fd;
  try {
    fs.mkdirSync(claimsDir(), { recursive: true });
    fd = fs.openSync(file, "wx");
  } catch (e) {
    return { ok: false, reason: e && e.code === "EEXIST" ? "already-claimed" : `claim-failed: ${e && e.message}` };
  }
  try {
    fs.writeSync(fd, JSON.stringify({ state: "active", pid: process.pid, at: new Date().toISOString() }) + "\n");
  } finally { fs.closeSync(fd); }
  return { ok: true, reason: "" };
}

function recordAttempt(sha) {
  if (peek(sha) !== "active") throw new Error("no active claim");
  fs.appendFileSync(fileOf(sha, ".attempts"), `${new Date().toISOString()}\n`);
}

function recordCreated(sha, url) {
  if (peek(sha) === "unclaimed") throw new Error("no claim");
  fs.appendFileSync(fileOf(sha, ".created"), `${String(url)}\n`);
}

function finish(sha) {
  let attempted = true;
  try { fs.readFileSync(fileOf(sha, ".attempts")); } catch (e) { if (e && e.code === "ENOENT") attempted = false; }
  if (!attempted) {
    fs.rmSync(fileOf(sha, ".json"), { force: true });
    try { fs.rmSync(fileOf(sha, ".created"), { force: true }); } catch (_) { /* stale record only */ }
    return "released";
  }
  fs.writeFileSync(fileOf(sha, ".json"), JSON.stringify({ state: "spent", pid: process.pid, at: new Date().toISOString() }) + "\n");
  return "spent";
}

module.exports = { validateFinalArtifact, readTargetRepo, peek, claim, recordAttempt, recordCreated, finish, SLUG_RE };
