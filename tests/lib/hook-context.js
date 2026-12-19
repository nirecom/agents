"use strict";
// contextOf(file, event, stdout) — the context the model receives from one hook run, "" when none.
// Claude Code drops a context printed in the wrong shape without an error, so a wrong shape reads as "".
// CLI: node hook-context.js <hook file> <event>, hook stdout on stdin; exit 3 when there is no context.

const path = require("path");

// Its stdout reaches the model through the /compact output row, not as hook context.
const TOP_LEVEL_HOOKS = new Set(["post-compact.js"]);

function contextOf(file, event, stdout) {
  let out;
  try { out = JSON.parse(String(stdout).trim()); } catch (_) { return ""; }
  if (out === null || typeof out !== "object") return "";
  const nested = out.hookSpecificOutput;
  const hasTopLevel = Object.prototype.hasOwnProperty.call(out, "additionalContext");
  let ctx;
  if (TOP_LEVEL_HOOKS.has(path.basename(String(file)))) {
    ctx = nested === undefined ? out.additionalContext : "";
  } else {
    ctx = nested && event && nested.hookEventName === event && !hasTopLevel ? nested.additionalContext : "";
  }
  return typeof ctx === "string" ? ctx : "";
}

if (require.main === module) {
  const ctx = contextOf(process.argv[2], process.argv[3], require("fs").readFileSync(0, "utf8"));
  process.stdout.write(ctx);
  if (ctx === "") process.exitCode = 3;
}

module.exports = { contextOf };
