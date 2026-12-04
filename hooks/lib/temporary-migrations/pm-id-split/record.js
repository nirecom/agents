"use strict";
// --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
// deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
// The completion record <listStateRoots()[0]>/pm-id-migration.json {version:1, local_done_at, notes_done_at,
// done_at, excluded?}. Only write() changes it, inside the PM lock, as a temp file renamed over the record.
const fs = require("fs");
const path = require("path");
const { listStateRoots } = require("../../../workflow-state/state-io/state-root");

const recordPath = () => path.join(listStateRoots()[0], "pm-id-migration.json");

function status() {
  try {
    const r = JSON.parse(fs.readFileSync(recordPath(), "utf8"));
    return r && typeof r === "object" && !Array.isArray(r) ? r : {};
  } catch (_) { return {}; }
}

const excludedSet = (rec) => new Set((Array.isArray((rec || status()).excluded) ? (rec || status()).excluded : []).filter((v) => typeof v === "string").map((v) => v.toLowerCase()));

// write(patch) -> the new record; done_at follows once local_done_at and notes_done_at are both set.
function write(patch) {
  const next = Object.assign({}, status(), patch, { version: 1 });
  if (next.local_done_at && next.notes_done_at && !next.done_at) next.done_at = new Date().toISOString();
  const file = recordPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
  fs.renameSync(tmp, file);
  return next;
}

module.exports = { recordPath, status, excludedSet, write };
// --- END temporary: pm.tag → pm.id migration ---
