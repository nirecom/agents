"use strict";
// bin/lib/mcp-fs-server/read-log.js — the record of what the server returned and could not return (#2929 Step 20-7).
// One JSON line per path, appended to the file MCP_FS_READ_LOG names before the reply goes out; no content is written.
//   {"kind":"served","path":"<rel>","sha256":"<hex of the bytes read>"}
//   {"kind":"unserved","path":"<rel>","scope":"target"|"search","reason":"missing"|"too-large"|"binary"|"unreadable"}

const crypto = require("node:crypto");
const fs = require("node:fs");

const served = (rel, bytes) => ({ kind: "served", path: rel, sha256: crypto.createHash("sha256").update(bytes).digest("hex") });
const unserved = (rel, scope, reason) => ({ kind: "unserved", path: rel, scope, reason });

// appendRecords(records) — a no-op without MCP_FS_READ_LOG; throws when the lines cannot be written.
function appendRecords(records) {
  const file = process.env.MCP_FS_READ_LOG;
  if (!file || records.length === 0) return;
  fs.appendFileSync(file, records.map((record) => `${JSON.stringify(record)}\n`).join(""));
}

module.exports = { served, unserved, appendRecords };
