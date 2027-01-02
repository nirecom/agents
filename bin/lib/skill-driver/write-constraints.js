"use strict";
// The limits of the edit-blocking hooks as lines of a writer launch (#2101), so that the writer knows them before
// it edits. The hooks still judge; nothing is blocked here. Each SSOT is loaded inside its own reader, so that one
// that fails to load costs only its constraint.

const { exec, line, step, oneLine } = require("./frame");

const GIT_TIMEOUT_MS = 15000;

function fileSize() {
  const { LIMITS } = require("../../../hooks/lib/size-limits");
  const limits = ["code", "prompt", "docs"].map((k) => `${k} ${LIMITS[k].hard} ${LIMITS[k].unit}`).join(", ");
  return [`File size limits (HARD): ${limits}; over the limit, only an edit that shrinks the file passes.`];
}

// Like the hook, it reads the .env file only, never process.env.
function commentBlock() {
  const { parseMaxLines, parseExtensions } = require("../../../hooks/lib/comment-block-scan");
  const { readDefaultEnvFile } = require("../../../hooks/lib/load-env");
  const env = readDefaultEnvFile() || {};
  if (env.COMMENT_BLOCK_ENFORCE === "off") return [];
  const files = parseExtensions(env.CODE_FILE_EXTENSIONS).map((e) => `.${e}`).join(", ");
  return [`Comment block: at most ${parseMaxLines(env.COMMENT_BLOCK_MAX_LINES)} consecutive comment lines in ${files} files; a blank line does not split a block.`];
}

// Any doubt about the repo shows the markers.
function markersOff() {
  try {
    const top = exec("git", ["rev-parse", "--show-toplevel"], { timeout: GIT_TIMEOUT_MS });
    return top.code === 0 && require("../../../hooks/lib/test-gates/placement").caseMarkerOff(top.out.trim());
  } catch {
    return false;
  }
}

function caseMarkers() {
  if (markersOff()) return [];
  const { loadRegistry, entriesWhere } = require("../../../hooks/lib/test-language-registry");
  return entriesWhere("case-marker", loadRegistry()).map((e) =>
    `Case markers, ${e.patterns.join(", ")} test files under tests/ with 2 or more paths in the \`Tests:\` header: ${e.diagnostics.markerWrapHint} (${e.notationDoc}).`);
}

const READERS = [["file size", fileSize], ["comment block", commentBlock], ["case markers", caseMarkers]];

// constraintLines() -> the body items of a launch; it never throws.
function constraintLines() {
  const shown = [];
  const skipped = [];
  for (const [name, read] of READERS) {
    try {
      shown.push(...read().map((text) => line("CONSTRAINT", text)));
    } catch (e) {
      skipped.push(line("CONSTRAINT_SKIPPED", `${name}: ${oneLine((e && e.message) || e)}`));
    }
  }
  return [...shown, ...skipped, ...(shown.length > 0 ? [step("Put every CONSTRAINT= line above into the prompt of the writer verbatim.")] : [])];
}

module.exports = { constraintLines };
