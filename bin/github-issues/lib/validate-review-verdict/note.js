"use strict";
// validate-review-verdict/note.js — the one comment-safe line that records a review on GitHub.

const { NOTE_REASON_MAX } = require("./constants");

// Strips to a fixed point: removing `<!--` from `<!<!--- ->` in one pass leaves a new `<!--`.
function stripCommentMarkers(s) {
  let out = s;
  let prev;
  do {
    prev = out;
    out = out.replace(/<!--/g, "").replace(/-->/g, "");
  } while (out !== prev);
  return out;
}

// A FIXED template with only sanitized fragments interpolated: the reviewer's reason is untrusted text.
function formatNote(surveyVerdict, reviewVerdict, status, reason) {
  const clean = (v) =>
    stripCommentMarkers(String(v === undefined || v === null ? "" : v))
      .replace(/[\r\n\t]+/g, " ")
      .replace(/\s{2,}/g, " ")
      .trim();
  let r = clean(reason);
  // Truncation is inclusive of the ellipsis, so the fragment never exceeds the budget
  // and a cut is always visible to the reader.
  if (r.length > NOTE_REASON_MAX) r = r.slice(0, NOTE_REASON_MAX - 1) + "…";
  return (
    "verdict review: survey verdict " + clean(surveyVerdict) +
    " -> review verdict " + clean(reviewVerdict) +
    " (" + clean(status) + ")" +
    (r ? " — " + r : "")
  );
}

module.exports = { stripCommentMarkers, formatNote };
