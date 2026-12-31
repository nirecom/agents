"use strict";
// What the parts of clarify-intent-driver.js share: the stored state, issue references, the files of the session.
// phase: companions | judge | batch | add-confirm | interview | type | refs | paths | write

const fs = require("node:fs");
const F = require("../../../../bin/lib/skill-driver/frame");
const { sanitizeInline } = require("../../../../hooks/lib/untrusted-text-sanitize");
const { extractRepoId } = require("../../../../hooks/lib/parse-remote-url");
const { rowFor } = require("../../../../hooks/workflow-state/plan-step-table");
const { resolvePlanArtifactOwner } = require("../../../../hooks/workflow-state/plan-artifact-owner");

const STEP_NAME = "clarify_intent";
const REF = "(?:[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)?)?#\\d+";

function load(c, ...phases) {
  const s = c.load();
  F.need(phases.includes(s.phase), `the run is at "${s.phase}", which takes no --at ${c.opts.at}${c.result ? ` --result ${c.result}` : ""}`);
  return s;
}

const unique = (list) => [...new Set(list)];
const refsIn = (text) => unique(String(text).match(new RegExp(REF, "g")) || []);
// split("owner/repo#5") -> {repo: "owner/repo", number: "5"}; repo is "" for an issue of the current repository.
function split(ref) {
  const at = ref.lastIndexOf("#");
  return { repo: ref.slice(0, at), number: ref.slice(at + 1) };
}

// Text of an issue on one line: it opens no sentinel, and holds no separator of OPTIONS_DISPLAY.
const clean = (v) => F.oneLine(sanitizeInline(v === undefined || v === null ? "" : v)).replace(/<</g, "< <").replace(/\|/g, "/").replace(/\s+/g, " ");

function readOr(file, fallback) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (_e) {
    return fallback;
  }
}
const planText = (c, leaf) => readOr(`${c.plansDir}/${c.sid}-${leaf}.md`, null);

function intentPath(c) {
  const { plansDir } = c;
  try {
    return resolvePlanArtifactOwner(c.sid, rowFor(STEP_NAME).suffix, undefined, { plansDir }).path.replace(/\\/g, "/");
  } catch (e) {
    return F.stop(`the intent path cannot be resolved, so do not write it: ${e.message}`);
  }
}

// primaryRepo() -> "owner/repo" of the origin of the working directory, or "".
function primaryRepo() {
  const r = F.exec("git", ["remote", "get-url", "origin"]);
  return (r.code === 0 && extractRepoId(r.out.trim())) || "";
}

// fullRef(ref, primary): owner/repo#N, or #N for an issue of the primary; a short name takes the owner of the primary.
function fullRef(ref, primary) {
  const { repo, number } = split(ref);
  const full = repo && !repo.includes("/") && primary ? `${primary.split("/")[0]}/${repo}` : repo;
  return full.toLowerCase() === primary.toLowerCase() ? `#${number}` : `${full}#${number}`;
}

module.exports = { STEP_NAME, REF, load, unique, refsIn, split, clean, readOr, planText, intentPath, primaryRepo, fullRef };
