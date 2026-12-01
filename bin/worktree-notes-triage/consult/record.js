"use strict";

// The consult record <plans>/<sid>-followup-consult.json (#3198) and the placement match that
// run-placement.sh runs before any effect: a placement is used only when the resolved record holds an
// option with exactly these keys and this placement.
// CLI: record.js match-placement --session <sid> --kind into|parent --number N --finding-key K...
//   prints MATCH=yes or MATCH=no (reason on stderr); exit 0, or 2 on bad arguments.

const fs = require("fs");
const path = require("path");
const { getWorkflowPlansDir } = require("../../../hooks/lib/workflow-plans-dir");

const SID_RE = /^[A-Za-z0-9_-]{1,128}$/;

const recordFile = (sid) => path.join(getWorkflowPlansDir(), `${sid}-followup-consult.json`);

function readRecord(sid) {
  try { return JSON.parse(fs.readFileSync(recordFile(sid), "utf8")); } catch (_e) { return null; }
}

// matchPlacement(sid, keys, kind, number) -> { ok, reason }.
function matchPlacement(sid, keys, kind, number) {
  if (!SID_RE.test(String(sid || ""))) return { ok: false, reason: "session id is empty or malformed" };
  const record = readRecord(sid);
  if (!record) return { ok: false, reason: "no consult record for this session" };
  if (!record.result || !Array.isArray(record.result.options)) return { ok: false, reason: "the consult record is not resolved" };
  const want = new Set(keys);
  const hit = record.result.options.some((o) => o && Array.isArray(o.keys) && o.keys.length === want.size
    && o.keys.every((k) => want.has(k)) && o.placement
    && o.placement.kind === kind && String(o.placement.number) === String(number));
  return hit ? { ok: true, reason: "" } : { ok: false, reason: `no consult option holds these keys with ${kind} #${number}` };
}

function main(argv) {
  const keys = [];
  const f = {};
  if (argv[0] !== "match-placement") return null;
  for (let i = 1; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (value === undefined) return null;
    if (flag === "--finding-key") keys.push(value);
    else if (["--session", "--kind", "--number"].includes(flag) && f[flag] === undefined) f[flag] = value;
    else return null;
  }
  if (!["into", "parent"].includes(f["--kind"]) || !f["--number"] || keys.length === 0) return null;
  return matchPlacement(f["--session"], keys, f["--kind"], f["--number"]);
}

if (require.main === module) {
  const r = main(process.argv.slice(2));
  if (r === null) {
    process.stderr.write("usage: record.js match-placement --session <sid> --kind into|parent --number N --finding-key K...\n");
    process.exit(2);
  }
  if (!r.ok) process.stderr.write(`consult record: ${r.reason}; the placement falls back to the survey\n`);
  process.stdout.write(`MATCH=${r.ok ? "yes" : "no"}\n`);
}

module.exports = { SID_RE, recordFile, readRecord, matchPlacement };
