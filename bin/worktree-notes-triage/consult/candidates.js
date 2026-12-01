"use strict";

// Candidates of `consult` (#3198): the list's finalList + overflow only (autoHigh, LOW and not-defect
// never go to the PM). `sent` is the text the PM sees: loc and instance dropped, path-like tokens
// turned into <path>, PM tags removed, then sanitizeUntrustedField last. `title` is what the user sees.

const rules = require("../../lib/finding-rules");
const { sanitizeUntrustedField } = require("../../../hooks/lib/output-sanitize");
const { neutralizeTags } = require("../../../hooks/lib/finding-approval");
const { groupEntries } = require("../groups");

const TITLE_MAX = 200;
const PATH_TOKEN_RE = /^(?:[A-Za-z]:)?[^\s]*[\\/][^\s]*$/;

// Neutralize after sanitizing: removed characters could otherwise join into a tag.
const displayTitle = (body) => neutralizeTags(sanitizeUntrustedField(body, TITLE_MAX));

function sentText(e, tags) {
  let s = String(e.body || "");
  for (const drop of [e.loc, e.instance].concat(tags)) {
    if (typeof drop === "string" && drop !== "") s = s.split(drop).join(" ");
  }
  s = s.split(/\s+/).filter(Boolean).map((tok) => (PATH_TOKEN_RE.test(tok) ? "<path>" : tok)).join(" ");
  return sanitizeUntrustedField(s, TITLE_MAX);
}

// collectCandidates(notesText, tags) -> [{ key, lineNumber, section, severity, title, sent }].
function collectCandidates(text, tags) {
  const g = groupEntries(text, rules.handoffAvailable());
  return [].concat(g.finalList || [], g.overflow || []).map((e) => ({
    key: e.key,
    lineNumber: e.lineNumber,
    section: e.section,
    severity: e.severity || null,
    title: displayTitle(e.body),
    sent: sentText(e, tags),
  }));
}

module.exports = { collectCandidates, displayTitle };
