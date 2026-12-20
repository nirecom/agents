"use strict";
// Target paths and roots of the prose-read check (#1452). A root is a repo-relative directory
// prefix ("" = the checkout root), or null when the file's own place in the repo is unknown.
// A target is a repo path that is not under tests/ and that classifyRepoPath files as prompt or docs.

const path = require("path");
const { classifyRepoPath } = require("../../size-classify");

const EXCLUDED = /^tests\/(_archive|lib)\//;
const LINE_COUNT = "PROSE_LINE_COUNT";
const TEXT_READ = "PROSE_TEXT_READ";

const inRange = (rel) => rel.startsWith("tests/") && !EXCLUDED.test(rel);

// selfDir(rel) — the repo directory of the judged file, or null when rel is not repo-relative.
const selfDir = (rel) => (/^tests\//.test(rel || "") ? path.posix.dirname(rel) : null);

const dropDots = (t) => t.replace(/^(\.\.?\/)+/, "");

// under(prefix, rest) — the repo path rest names from the root prefix, or null outside the repo.
function under(prefix, rest) {
  if (prefix === null) return dropDots(rest.replace(/^\/+/, ""));
  const p = path.posix.normalize(prefix ? `${prefix}/${rest}` : rest || ".").replace(/\/$/, "");
  if (p === ".." || p.startsWith("../") || p.startsWith("/")) return null;
  return p === "." ? "" : p;
}

// targetTail(p) — p as a prompt/docs target, or null.
function targetTail(p) {
  if (typeof p !== "string") return null;
  const t = dropDots(p);
  if (!t.endsWith(".md") || /[\s$`*?[\]{}\\]/.test(t) || t.startsWith("tests/")) return null;
  const kind = classifyRepoPath(t);
  return kind === "prompt" || kind === "docs" ? t : null;
}

// languageOf(rel, text) — "bash", "js" or null (not judged).
function languageOf(rel, text) {
  const ext = path.posix.extname(rel || "").toLowerCase();
  if (ext === ".sh" || ext === ".bash") return "bash";
  if (ext === ".js" || ext === ".cjs" || ext === ".mjs") return "js";
  if (ext) return null;
  const first = String(text || "").split("\n", 1)[0];
  if (/^#!.*\b(bash|sh)\b/.test(first)) return "bash";
  if (/^#!.*\bnode\b/.test(first)) return "js";
  return null;
}

// literalTails(text) — the target paths written anywhere in text (the --scan WARN of a language
// the check does not judge).
function literalTails(text) {
  const out = [];
  for (const m of String(text).matchAll(/[\w./-]+\.md\b/g)) {
    const t = targetTail(m[0]);
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

module.exports = { EXCLUDED, LINE_COUNT, TEXT_READ, inRange, selfDir, under, targetTail, languageOf, literalTails };
