"use strict";
// bin/lib/jev-replay/rebuild-child.js — the child process of rebuild.js (#2985 D5). Its plans,
// workflow-state and agents-state dirs are the parent's scratch dir, so the production
// buildJevInput writes only there. Builds the detail-skip input of <sid> at <stage> without the
// judgment header lines (the bytes a pre-#2985 query sent) and prints {"text": ...} on stdout.
// Usage: node rebuild-child.js <sid> <ticket> <stage>

const path = require("path");

const REPO = path.resolve(__dirname, "..", "..", "..");
const { buildJevInput } = require(path.join(REPO, "hooks", "lib", "jev", "two-stage", "jev-input.js"));
const { registryEntry } = require(path.join(REPO, "hooks", "lib", "jev", "registry.js"));

const POINT = "detail-skip";

function main(argv) {
  const [sid, tid, stage] = argv;
  const entry = registryEntry(POINT);
  if (!sid || !tid || !entry || !entry.required_sections_by_stage[stage]) return 2;
  const planSections = (entry.plan_sections_by_stage && entry.plan_sections_by_stage[stage]) || [];
  const built = buildJevInput(sid, stage, tid, entry.required_sections_by_stage[stage], { planSections });
  process.stdout.write(JSON.stringify({ text: built.text }));
  return 0;
}

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`jev-replay rebuild: ${e && e.message ? e.message : e}\n`);
    process.exitCode = 1;
  }
}

module.exports = { main };
