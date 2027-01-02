"use strict";
// hooks/lib/issue-create-artifact/content.js — is what the dispatcher is about to file what the final
// artifact's `filing_content` names (#3342)? Only artifacts without a completed review are compared.
const crypto = require("crypto");
const fs = require("fs");
const { toWindowsPath } = require("../branch-diff");

// Every other way to give a title or a body: it could replace what the two read flags said.
const OTHER_FORM_RE = /^(?:--body$|--body=|--title=|--body-file=|-[tbF])/;

const shaOf = (data) => crypto.createHash("sha256").update(data).digest("hex");
function shaOfFile(file) {
  try { return shaOf(fs.readFileSync(toWindowsPath(file))); } catch (_) { return null; }
}

// readContent(text) -> {title, bodyFile, manifest, mergedFinding}, or null when the shape is not accepted.
// text: NUL-ended elements — the passthrough arguments, then the manifest path and the merged-finding path.
function readContent(text) {
  const items = String(text).split("\0");
  if (items.pop() !== "" || items.length < 2) return null;
  const [manifest, mergedFinding] = items.splice(-2);
  const found = {};
  for (let i = 0; i < items.length; i++) {
    if (OTHER_FORM_RE.test(items[i])) return null;
    if (items[i] !== "--title" && items[i] !== "--body-file") continue;
    if (found[items[i]] !== undefined || i + 1 >= items.length) return null;
    found[items[i]] = items[++i];
  }
  return { title: found["--title"], bodyFile: found["--body-file"], manifest, mergedFinding };
}

// contentMatches(doc, text) -> boolean.
function contentMatches(doc, text) {
  const want = doc.filing_content;
  const got = readContent(text);
  if (!want || typeof want !== "object" || !got) return false;
  const same = (sha, hash) => typeof hash === "string" && sha === hash;
  if (doc.verdict === "bulk-sub-of") {
    return got.title === undefined && got.bodyFile === undefined && same(shaOfFile(got.manifest), want.manifest_sha256);
  }
  if (got.manifest !== "") return false;
  if (doc.verdict === "reopen") return same(shaOfFile(got.mergedFinding), want.body_sha256);
  return got.mergedFinding === "" && got.title !== undefined && got.bodyFile !== undefined
    && same(shaOf(got.title), want.title_sha256) && same(shaOfFile(got.bodyFile), want.body_sha256);
}

module.exports = { contentMatches };
