"use strict";
// trustOf(folder, {claudeJson, platform}) -> "trusted" | "untrusted" | "undecidable" (#3380), from the per-folder record
// of Claude Code's .claude.json. On Windows Claude Code writes the key only as C:/... (capital drive, slashes), so a key
// in another spelling is no record. No file means no folder was ever trusted.

const fs = require("fs");

const keyOf = (folder, platform) => (platform === "win32"
  ? folder.replace(/\\/g, "/").replace(/^([a-z]):/, (_, d) => `${d.toUpperCase()}:`) : folder);

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function trustOf(folder, { claudeJson, platform = process.platform }) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(claudeJson, "utf8"));
  } catch (e) {
    return e.code === "ENOENT" ? "untrusted" : "undecidable";
  }
  if (!isObject(data)) return "undecidable";
  const key = keyOf(folder, platform);
  const record = isObject(data.projects) && Object.prototype.hasOwnProperty.call(data.projects, key) ? data.projects[key] : null;
  return isObject(record) && record.hasTrustDialogAccepted === true ? "trusted" : "untrusted";
}

module.exports = { trustOf };
