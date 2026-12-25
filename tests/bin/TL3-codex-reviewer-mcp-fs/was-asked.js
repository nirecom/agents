"use strict";
// was-asked.js <request-log> <repo> <path> — exit 0 when a read_file request for <path> is in the log the
// shim keeps in its `asked` mode. Relative paths resolve against <repo>, so the spelling does not matter.
const fs = require("fs");
const path = require("path");

const [log, repo, wanted] = process.argv.slice(2);
const full = (p) => {
  const resolved = path.resolve(repo, String(p));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
};
const lines = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
const asked = lines.map((line) => JSON.parse(line).params || {})
  .some(({ name, arguments: args }) => name === "read_file" && args && args.path && full(args.path) === full(wanted));
process.exit(asked ? 0 : 1);
