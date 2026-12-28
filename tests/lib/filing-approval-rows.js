"use strict";
// Writes and reads the finding-filing approval record (#3329 format) for bash tests. Usage:
//   node filing-approval-rows.js <state dir> <sid> typed          a fresh record with one /issue-create
//   node filing-approval-rows.js <state dir> <sid> answer <key>…  a fresh record with one answer for one key set
//   node filing-approval-rows.js <state dir> <sid> left           prints the keys (or type) of the unspent records

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const [dir, sid, mode, ...keys] = process.argv.slice(2);
const APPROVAL = path.join(dir, `${sid}.finding-filing-approval`);

function put(record, row) {
  const prompt_id = crypto.randomBytes(8).toString("hex");
  const at = new Date().toISOString();
  const full = { id: crypto.randomBytes(8).toString("hex"), dialog_id: null, keys: null, slots: 1, at, ...record };
  fs.writeFileSync(path.join(dir, `${sid}.finding-filing-prompt`), JSON.stringify({ id: prompt_id }));
  fs.writeFileSync(APPROVAL, `\n${JSON.stringify({ prompt_id, at, ...row(full) })}`);
}
function left() {
  if (!fs.existsSync(APPROVAL)) return "";
  const rows = fs.readFileSync(APPROVAL, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const used = new Set(rows.filter((r) => r.event === "used").map((r) => r.record_id));
  const records = rows.flatMap((r) => (r.record ? [r.record] : r.records || []));
  return records.filter((r) => !used.has(r.id)).flatMap((r) => (r.keys ? r.keys.flat() : [r.type])).sort().join(",");
}

if (mode === "typed") put({ type: "typed-command" }, (record) => ({ event: "prompt", record }));
else if (mode === "answer") {
  put({ type: "askuser-answer", dialog_id: "notes-promotion.final-list", keys: [keys] }, (record) => ({ event: "answer", tool_use_id: "toolu_rows", records: [record] }));
} else if (mode === "left") process.stdout.write(left());
else { console.error("usage: filing-approval-rows.js <state dir> <sid> typed|answer <key>…|left"); process.exit(2); }
