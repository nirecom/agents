#!/usr/bin/env node
"use strict";
// scope-out-to-sent.js <agents-root> <sid> <scope-out> <base-tree> <head> — the loop's step between two
// code rounds (#2929 Steps 3/6), for tests/bin/feature-2929-code-delta.sh only: turns the reviewer's
// scope-out (one "<kind>\t<path>[\t<oid>]" line each; assumed field order, kind may carry CP_) into
// security-code-review-sent.json. An ADOPTED line without an oid exits 1.
if (process.env.TEST_FIXTURE_GROUP !== "feature-2929-code-delta") {
  console.error("run through the feature-2929-code-delta entry");
  process.exit(1);
}
const fs = require("node:fs");
const path = require("node:path");

const [root, sid, out, baseTree, head] = process.argv.slice(2);
const io = require(path.join(root, "hooks", "workflow-state", "state-io"));
const cd = require(path.join(root, "hooks", "workflow-state", "state-io", "control-dir"));
io.markStep(sid, "clarify_intent", "in_progress");
const sent = { entries: {}, dropped: [], withheld: [], base_tree: baseTree, head };
for (const line of fs.readFileSync(out, "utf8").split(/\r?\n/).filter(Boolean)) {
  const f = line.split("\t");
  const kind = f[0].replace(/^CP_/i, "").toLowerCase();
  const oid = f.find((x, i) => i > 0 && /^([0-9a-f]{40}|-)$/.test(x));
  const p = f.find((x, i) => i > 0 && x !== oid);
  if (kind === "adopted") {
    if (!oid) {
      console.error(`scope-out: ADOPTED without oid: ${line}`);
      process.exit(1);
    }
    sent.entries[p] = oid;
  } else if (kind === "dropped") {
    sent.dropped.push(p);
  } else if (kind === "withheld") {
    sent.withheld.push(p);
  }
}
const dst = cd.controlPath(sid, "security-code-review-sent.json", { forWrite: true });
fs.mkdirSync(path.dirname(dst), { recursive: true });
fs.writeFileSync(dst, JSON.stringify(sent));
