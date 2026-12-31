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

// pmBlock(pm, b, arm) -> the PM block within b bytes. With arm and pm.renderParts, the cut lines go to arm(rest)
// and the block ends with the teaser; arm returning false (the queue could not take them) falls back to the
// pointer-ended renderWithin, so no teaser promises a continuation that will not come (#3056 p3).
function pmBlock(pm, b, arm) {
  if (typeof arm !== "function" || typeof pm.renderParts !== "function") return pm.renderWithin(b);
  const p = pm.renderParts(b);
  const rest = (Array.isArray(p.rest) ? p.rest : [p.rest]).filter((l) => typeof l === "string" && l.trim() !== "");
  // An empty rest still replaces the queue, so a stale continuation of an earlier output does not follow this one.
  const armed = arm(rest);
  return rest.length === 0 || armed ? p.text : pm.renderWithin(b);
}

// assembleWithinBudget({anchor, head, rest, pm, userText, budget, arm}) -> the joined output.
// anchor/head/rest: line arrays; pm: {minimalBytes, renderWithin(n), renderParts?(n)} or null; userText(maxBytes)
// -> string | null; arm(lines) -> true when the cut PM lines were queued for the next outputs.
// Output order: anchor, head, pm block, rest, user-instructions (callers pass rest = the blocks after the PM block).
function assembleWithinBudget(o) {
  const budget = Number.isInteger(o.budget) ? o.budget : HOOK_OUTPUT_MAX_BYTES;
  const anchor = o.anchor || [];
  const fixed = [...anchor, ...(o.head || []), ...(o.rest || [])].filter((l) => l !== null && l !== undefined);
  const fixedBytes = fixed.length ? bytes(fixed.join("\n")) : 0;
  const pmMin = o.pm ? o.pm.minimalBytes + 1 : 0;
  const room = budget - fixedBytes - pmMin;
  const ui = typeof o.userText === "function" ? o.userText(Math.min(USER_TEXT_MAX_BYTES, Math.max(0, room - USER_TEXT_FRAME))) : null;
  const pmText = o.pm ? pmBlock(o.pm, Math.max(o.pm.minimalBytes, room - (ui ? bytes(ui) + 1 : 0) + o.pm.minimalBytes), o.arm) : null;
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

// part0Face(sid, pm, deadlineAt) -> a fixed-size face whose block is part 0: the split delivery runs once, here. The
// session wait detail lines (pm.waitLead, #3228) lead the queue ahead of parts 1..n.
function part0Face(sid, pm, deadlineAt) {
  const text = require("./pm-instructions/delivery").splitDelivery(sid, pm, { lead: pm.waitLead || [], deadlineAt }).text;
  return { minimalBytes: bytes(text), renderWithin: () => text };
}

// finishOutput(lines, anchorCount, pm, sid?) ->the SessionStart / PostCompact additionalContext: lines, then the PM
// block, then user-instructions. Only a PM face (preparePmInjection's object) goes through the budget; any other
// session keeps the plain join, byte for byte. With sid, the cut PM lines replace the session's continuation queue;
// with opts.split (SessionStart, whose slots print parts 1..n in the same event), the PM block is part 0 and parts
// 1..n replace the queue instead (delivery.splitDelivery, #3056 p3 S1-3). PostCompact has no slots: no split.
// opts.deadlineAt (absolute ms) bounds the wait for the queue's lock; on a timeout the block ends with the pointer.
function finishOutput(lines, anchorCount, pm, sid, opts) {
  if (pm && typeof pm === "object") {
    const split = sid && opts && opts.split && typeof pm.part0 === "function";
    const face = split ? part0Face(sid, pm, opts.deadlineAt) : pm;
    const arm = sid && !split ? (rest) => require("./pm-instructions/delivery").armRest(sid, rest) : undefined;
    return assembleWithinBudget({ anchor: lines.slice(0, anchorCount), head: lines.slice(anchorCount), pm: face, userText: userInstructions, arm });
  }
  const ui = userInstructions();
  return [...lines, ...(pm ? [pm] : []), ...(ui ? [ui] : [])].join("\n");
}

module.exports = { HOOK_OUTPUT_MAX_BYTES, USER_TEXT_MAX_BYTES, FULL_DUTIES, assembleWithinBudget, finishOutput };
