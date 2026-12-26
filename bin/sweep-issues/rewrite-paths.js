"use strict";
// Replaces the moved repository paths in an issue title and body, and reports the ones it leaves (#2708).

const { extractPaths } = require("./scan-stale-paths");

// Names no path: the next scan would pick it up as one more path to fix.
const UPDATED_NOTE = "(移動した file の path を、現在の場所に更新しました。)"; // lang-check: ignore (user-facing text)

function withNote(body) {
  const text = body.trimEnd();
  if (text.split(/\r?\n/).pop() === UPDATED_NOTE) return body;
  return text === "" ? UPDATED_NOTE : `${text}\n\n${UPDATED_NOTE}`;
}

// rewriteIssue({title, body}, moves) -> {title, body, changed:[{path, target, field}],
// remaining:[{path, field, reason}]}; one entry per path and field. `moves` is the Map of classifyPaths.
function rewriteIssue({ title, body }, moves) {
  const text = { title: title || "", body: body || "" };
  const changed = new Map();
  const remaining = new Map();

  // From the last occurrence to the first, so the offsets still to come stay valid.
  for (const { path, field, start, end, independent } of extractPaths(text).reverse()) {
    const { state, target } = moves.get(path) || { state: "unknown" };
    if (state === "exists") continue;
    const key = `${field}\t${path}`;
    if (state === "moved" && independent) {
      text[field] = text[field].slice(0, start) + target + text[field].slice(end);
      changed.set(key, { path, target, field });
    } else {
      remaining.set(key, { path, field, reason: state === "moved" ? "not-independent" : state });
    }
  }

  const result = { changed: [...changed.values()].reverse(), remaining: [...remaining.values()].reverse() };
  if (changed.size === 0) return { title, body, ...result };
  return { title: text.title, body: withNote(text.body), ...result };
}

module.exports = { rewriteIssue, UPDATED_NOTE };
