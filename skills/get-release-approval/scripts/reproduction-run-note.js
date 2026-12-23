#!/usr/bin/env node
"use strict";
// skills/get-release-approval/scripts/reproduction-run-note.js — #3229 S9.
// Usage: node reproduction-run-note.js --session <sid>
// Prints the reproduction result line of the session (hooks/lib/reproduction-result.js), for the user
// at release. Exit 0 with the line, or with nothing for a session that is not a bug fix; exit 1 with
// the reason when the result cannot be shown; 2 usage error.

const path = require("path");

const ROOT = path.join(__dirname, "..", "..", "..");

function main() {
  const i = process.argv.indexOf("--session");
  const sid = i > 0 ? process.argv[i + 1] : "";
  if (!/^[A-Za-z0-9_-]+$/.test(sid || "")) {
    process.stderr.write("Usage: reproduction-run-note.js --session <sid>\n");
    process.exit(2);
  }
  const result = require(path.join(ROOT, "hooks", "lib", "reproduction-result")).resultOf(sid);
  if (result.kind === "not-required") return;
  if (result.kind === "shown") {
    process.stdout.write(`${result.line}\n`);
    return;
  }
  process.stdout.write(`${result.why}\n`);
  process.exitCode = 1;
}

main();
