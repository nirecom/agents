"use strict";
// Provider for the user-local instruction channel (#2240 Change 4): user-instructions.md at the
// agents checkout root (beside .env and CLAUDE.local.md, gitignored; template: user-instructions.example.md).
// Injected at SessionStart and PostCompact only. Design: docs/architecture/claude-code/lang-directives.md.

const fs = require("fs");
const path = require("path");

const USER_INSTRUCTIONS_FILE = path.join(__dirname, "..", "..", "user-instructions.md");
const MAX_BYTES = 4096;
const HEADER = "[user-instructions]";

// Cut at maxBytes, backing off over UTF-8 continuation bytes so no character is split.
function cutUtf8(buf, maxBytes) {
  let end = maxBytes;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end -= 1;
  return buf.subarray(0, end).toString("utf8");
}

// Comments are stripped before the cap, so a comment closing past MAX_BYTES never leaks;
// an unclosed <!-- swallows the rest of the file.
function stripComments(text) {
  return text.replace(/<!--[\s\S]*?-->/g, "").replace(/<!--[\s\S]*$/, "");
}

// The header line plus the comment-free content of file, or null when it is missing, unreadable or blank.
function readInstructionFile(file, header, maxBytes) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
  const stripped = stripComments(text);
  if (stripped.trim().length === 0) return null;
  return capWithHeader(stripped, header, Number.isInteger(maxBytes) ? Math.max(0, maxBytes) : MAX_BYTES);
}

// The header line plus text cut at maxBytes; a cut adds a header-derived truncation marker as the last line.
function capWithHeader(text, header, maxBytes) {
  const buf = Buffer.from(text, "utf8");
  const truncated = buf.length > maxBytes;
  const body = (truncated ? cutUtf8(buf, maxBytes) : text).trimEnd();
  const kept = truncated && body === "" ? [] : [body];
  return [header, ...kept].concat(truncated ? [`${header.slice(0, -1)} truncated at ${maxBytes} bytes]`] : []).join("\n");
}

// opts.maxBytes: the PM session's hook-output budget share (#3056); absent, the file's own MAX_BYTES cap.
function getUserInstructionsInjection(opts) {
  return readInstructionFile(USER_INSTRUCTIONS_FILE, HEADER, opts && opts.maxBytes);
}

module.exports = { USER_INSTRUCTIONS_FILE, MAX_BYTES, getUserInstructionsInjection, readInstructionFile, capWithHeader, stripComments };
