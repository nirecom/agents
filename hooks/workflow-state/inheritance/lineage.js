"use strict";
// Transcript lineage reader (#1305): the only place the evidence of PROVABLE DESCENT is read, since "same cwd +
// same branch" cannot tell a continuation from an unrelated session in the same worktree.
// Two evidence shapes, both written by Claude Code itself:
//   1. `forkedFrom.sessionId` — stamped on every row carried over from an earlier session.
//   2. a copied SessionStart / PostCompact hook attachment whose stdout carries the announce line
//      (hooks/lib/session-announce.js).
// Fail-open per line (a malformed row is skipped), fail-closed per file (an unreadable transcript reports
// readable:false, so the caller can tell "no ancestors" from "no evidence available").

const fs = require("fs");
const { SESSION_ID_ANNOUNCE_RE } = require("../../lib/session-announce");
const { SESSION_ID_VALID_RE } = require("../state-io/core");

const LINEAGE_HOOK_EVENTS = ["SessionStart", "PostCompact"];

// readLineageAncestors(transcriptPath, selfSessionId?) → { ancestors: string[], readable: boolean }
// `ancestors` is de-duplicated, nearest-first, and never holds the transcript's OWN session. The own ids come
// from the file itself (`entry.sessionId` on every row it wrote; the session's own announce line is copied
// into the same file), so it is read in two passes; selfSessionId, when given, is one more own id.
function readLineageAncestors(transcriptPath, selfSessionId) {
  if (typeof transcriptPath !== "string" || !transcriptPath) {
    return { ancestors: [], readable: false };
  }

  let content;
  try {
    content = fs.readFileSync(transcriptPath, "utf8");
  } catch (e) {
    return { ancestors: [], readable: false };
  }

  // Pass 1: parse once, and learn which ids this transcript claims as its own.
  const entries = [];
  const selfIds = new Set();
  if (typeof selfSessionId === "string" && selfSessionId) selfIds.add(selfSessionId);
  for (const line of content.split("\n")) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch (e) {
      continue; // fail-open: a malformed row is not evidence, nor an error
    }
    if (!entry || typeof entry !== "object") continue;
    entries.push(entry);
    if (typeof entry.sessionId === "string" && entry.sessionId) selfIds.add(entry.sessionId);
  }

  const seen = new Set();
  const ancestors = [];
  const add = (id) => {
    if (typeof id !== "string" || !id) return;
    if (!SESSION_ID_VALID_RE.test(id)) return; // not a well-formed session id — never used as a path segment
    if (selfIds.has(id)) return;
    if (seen.has(id)) return;
    seen.add(id);
    ancestors.push(id);
  };

  // Pass 2: collect the ancestry evidence, nearest-first by file order.
  for (const entry of entries) {
    if (entry.forkedFrom && typeof entry.forkedFrom === "object") {
      add(entry.forkedFrom.sessionId);
    }

    const att = entry.attachment;
    if (!att || typeof att !== "object") continue;
    if (att.exitCode !== 0) continue;
    if (LINEAGE_HOOK_EVENTS.indexOf(att.hookEvent) === -1) continue;
    const m = String(att.stdout || "").match(SESSION_ID_ANNOUNCE_RE);
    if (m) add(m[1]);
  }

  return { ancestors, readable: true };
}

// readClearOrigin(transcriptPath, selfSessionId?) -> {origin: string|null, readable: boolean}: the session a /clear
// came from, as the `derived-from` row Claude Code writes records it ({sessions:[{type, id, via:"clear"}]}, the
// real-machine V11b shape); the last such row wins.
// readable is false when the file cannot be read; origin null when no such row exists yet (#3056 p3).
function readClearOrigin(transcriptPath, selfSessionId) {
  let content;
  try { content = fs.readFileSync(transcriptPath, "utf8"); } catch (e) { return { origin: null, readable: false }; }
  let origin = null;
  for (const line of content.split("\n")) {
    if (!line.includes("derived-from")) continue;
    let entry;
    try { entry = JSON.parse(line); } catch (e) { continue; }
    if (!entry || entry.type !== "derived-from" || !Array.isArray(entry.sessions)) continue;
    for (const s of entry.sessions) {
      const id = s && s.via === "clear" ? s.id : null;
      if (typeof id === "string" && SESSION_ID_VALID_RE.test(id) && id !== selfSessionId) origin = id;
    }
  }
  return { origin, readable: true };
}

module.exports = { readLineageAncestors, readClearOrigin, LINEAGE_HOOK_EVENTS };
