"use strict";
// Whole-output byte budget of a PM session's SessionStart / PostCompact / promote context (#3056).
// Order: anchor + head + rest whole, then the PM block's minimal form, then user-instructions at
// min(4096, room), then the rest of the PM block; still over, one marker goes right after the anchor lines.

const HOOK_OUTPUT_MAX_BYTES = 8192;
const USER_TEXT_MAX_BYTES = 4096;
// The user-instructions header, its cut mark and their newlines (65 bytes), which its own cap does not count.
const USER_TEXT_FRAME = 72;
const FULL_DUTIES = "Run `node \"$AGENTS_MAIN_ROOT/bin/pm-instructions\" --timing session-start` now and read and follow the full duties it prints";

const bytes = (s) => Buffer.byteLength(s, "utf8");
const overMarker = (n, budget) => `[hook-output over budget: ${n} bytes > ${budget}; PM block cut to its minimal form] ${FULL_DUTIES}.`;

// assembleWithinBudget({anchor, head, rest, pm, userText, budget}) -> the joined output.
// anchor/head/rest: line arrays; pm: {minimalBytes, renderWithin(n)} or null; userText(maxBytes) -> string | null.
// Output order: anchor, head, pm block, rest, user-instructions (callers pass rest = the blocks after the PM block).
function assembleWithinBudget(o) {
  const budget = Number.isInteger(o.budget) ? o.budget : HOOK_OUTPUT_MAX_BYTES;
  const anchor = o.anchor || [];
  const fixed = [...anchor, ...(o.head || []), ...(o.rest || [])].filter((l) => l !== null && l !== undefined);
  const fixedBytes = fixed.length ? bytes(fixed.join("\n")) : 0;
  const pmMin = o.pm ? o.pm.minimalBytes + 1 : 0;
  const room = budget - fixedBytes - pmMin;
  const ui = typeof o.userText === "function" ? o.userText(Math.min(USER_TEXT_MAX_BYTES, Math.max(0, room - USER_TEXT_FRAME))) : null;
  const pmText = o.pm ? o.pm.renderWithin(Math.max(o.pm.minimalBytes, room - (ui ? bytes(ui) + 1 : 0) + o.pm.minimalBytes)) : null;
  const out = [...anchor, ...(o.head || []), pmText, ...(o.rest || []), ui].filter((l) => l !== null && l !== undefined);
  const n = bytes(out.join("\n"));
  if (n <= budget) return out.join("\n");
  return [...out.slice(0, anchor.length), overMarker(n, budget), ...out.slice(anchor.length)].join("\n");
}

// userInstructions(maxBytes) -> the user-instructions block, null when absent or on failure (fail-open).
function userInstructions(maxBytes) {
  try {
    return require("./user-instructions").getUserInstructionsInjection(maxBytes === undefined ? undefined : { maxBytes });
  } catch (_) {
    return null;
  }
}

// finishOutput(lines, anchorCount, pm) -> the SessionStart / PostCompact additionalContext: lines, then the PM
// block, then user-instructions. Only a PM face (preparePmInjection's object) goes through the budget; any other
// session keeps the plain join, byte for byte.
function finishOutput(lines, anchorCount, pm) {
  if (pm && typeof pm === "object") {
    return assembleWithinBudget({ anchor: lines.slice(0, anchorCount), head: lines.slice(anchorCount), pm, userText: userInstructions });
  }
  const ui = userInstructions();
  return [...lines, ...(pm ? [pm] : []), ...(ui ? [ui] : [])].join("\n");
}

module.exports = { HOOK_OUTPUT_MAX_BYTES, USER_TEXT_MAX_BYTES, FULL_DUTIES, assembleWithinBudget, finishOutput };
