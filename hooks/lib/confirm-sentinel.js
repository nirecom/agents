"use strict";
// hooks/lib/confirm-sentinel.js — finds a CONFIRM_{INTENT,OUTLINE,DETAIL} sentinel in a raw command.
// Shared by confirm-checkpoint.js (the dialog) and plan-link-turn-check.js, so both agree on what
// counts as a CONFIRM. The patterns are owned by sentinel-patterns.js; a raw command is not a lone
// echo, so the SSOT regex is reused with its `^echo "` / `"$` anchors dropped (#2256 S1-a).

const sentinelPatterns = require("./sentinel-patterns");

function unanchoredEcho(re) {
  return new RegExp(re.source.replace(/^\^echo "/, "").replace(/"\$$/, ""));
}

// Keyed by the workflow step (#2820); a caller needing the plan artifact name uses rowFor(step).suffix.
const CONFIRM_STEP_PATTERNS = [
  { step: "clarify_intent", re: unanchoredEcho(sentinelPatterns.CONFIRM_INTENT_LOOKSLIKE_RE) },
  { step: "outline", re: unanchoredEcho(sentinelPatterns.CONFIRM_OUTLINE_LOOKSLIKE_RE) },
  { step: "detail", re: unanchoredEcho(sentinelPatterns.CONFIRM_DETAIL_LOOKSLIKE_RE) },
];

// parseSentinel(command) -> { step } or null when no CONFIRM sentinel matches.
function parseSentinel(command) {
  if (typeof command !== "string" || command.length === 0) return null;
  for (const entry of CONFIRM_STEP_PATTERNS) {
    if (entry.re.test(command)) return { step: entry.step };
  }
  return null;
}

// The release's USER_VERIFIED sentinel (reason-bearing form only), checked by confirm-checkpoint
// against the PR presentation (#2935 S10). Kept apart from parseSentinel, which answers CONFIRM only.
const USER_VERIFIED_COMMAND_RE = unanchoredEcho(sentinelPatterns.USER_VERIFIED_RE_DQ);

const STANDALONE_ECHO = [
  { name: "CONFIRM_INTENT", re: sentinelPatterns.CONFIRM_INTENT_LOOKSLIKE_RE },
  { name: "CONFIRM_OUTLINE", re: sentinelPatterns.CONFIRM_OUTLINE_LOOKSLIKE_RE },
  { name: "CONFIRM_DETAIL", re: sentinelPatterns.CONFIRM_DETAIL_LOOKSLIKE_RE },
  { name: "USER_VERIFIED", re: sentinelPatterns.USER_VERIFIED_RE_DQ },
];

// standaloneEchoName(command) -> the sentinel name ("CONFIRM_DETAIL", "USER_VERIFIED", ...) when the
// trimmed command is exactly one anchored sentinel echo, else null. The quoted body must hold no
// character the shell expands or that closes the quote, so nothing else can run (#2935 C5).
function standaloneEchoName(command) {
  if (typeof command !== "string") return null;
  const c = command.trim();
  if (/["`$\\\r\n]/.test(c.slice(6, -1))) return null;
  const hit = STANDALONE_ECHO.find((e) => e.re.test(c));
  return hit ? hit.name : null;
}

module.exports = { CONFIRM_STEP_PATTERNS, USER_VERIFIED_COMMAND_RE, parseSentinel, standaloneEchoName };
