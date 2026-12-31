"use strict";
// The engine behind every stubbed CLI of the release driver tests (#3331); see world.js.
// answer(rel, specFile, logFile, argv): logs the call with its BOOTSTRAP_* variables, then answers with the first rule of spec[rel]
// whose `match` fits the joined argv. A call without a rule fails with exit 97.
const fs = require("node:fs");

function answer(rel, specFile, logFile, argv) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("BOOTSTRAP_")));
  fs.appendFileSync(logFile, `${JSON.stringify({ rel, argv, cwd: process.cwd(), env })}\n`);
  const rules = JSON.parse(fs.readFileSync(specFile, "utf8"))[rel] || [];
  const rule = rules.find((r) => new RegExp(r.match || "").test(argv.join(" ")));
  if (!rule) {
    process.stderr.write(`no fixture answer: ${rel} ${argv.join(" ")}\n`);
    process.exitCode = 97;
    return;
  }
  process.stdout.write(rule.stdout || "");
  process.stderr.write(rule.stderr || "");
  process.exitCode = rule.exit || 0;
}

module.exports = { answer };

if (require.main === module) {
  const [rel, specFile, logFile, ...argv] = process.argv.slice(2);
  answer(rel, specFile, logFile, argv);
}
