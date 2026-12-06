"use strict";
// tests/hooks/feature-3056-pm-level-wording.js
// Tests: hooks/pm-session/writer-common.js, bin/workflow/lib/next-step/quiet-exits.js, hooks/block-pm-state-write.js, bin/lib/pm-state/cli.js, bin/workflow/lib/workflow-init/phases/pm-scan.js
// Tags: TL2, scope:issue-specific, pm-session, pm-level, wording
// #3056 condition 9: the five model-facing texts that named /pm-add or /pm-remove with no subject now ask the
// user to type the command.
// Each site is checked on its string literals: every non-comment line naming /pm-add or /pm-remove names the
// user and typing, and the old subject-less phrase is gone.
// TL3 gap: whether a model reading the new text stops calling the Skill tool itself is not observable here; the
// guard file covers the deny that backs it.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const CLI_OLD_ADD = "add it (or its meta) with /pm-add first";
const codeLines = (text) => text.split(/\r?\n/).filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l));

// w1(rel, old): the old subject-less phrase is gone and every line naming /pm-add or /pm-remove names the user
// and typing.
function w1(rel, old) {
  test(`W1 ${rel}: the model-facing text asks the user to type /pm-*`, () => {
    const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.ok(!text.includes(old), `old phrase remains: ${old}`);
    // A literal may wrap over "+" lines: each hit is read with its neighbours.
    const all = codeLines(text);
    const lines = all.map((l, i) => (/\/pm-(add|remove)\b/.test(l) ? all.slice(Math.max(0, i - 1), i + 2).join(" ") : null)).filter(Boolean);
    assert.ok(lines.length >= 1, `${rel} no longer names /pm-add or /pm-remove`);
    for (const l of lines) {
      assert.match(l, /\buser\b/i, `${rel}: no user subject: ${l.trim()}`);
      assert.match(l, /\btyp(e|es|ed|ing)\b/i, `${rel}: no typing: ${l.trim()}`);
    }
  });
}

caseBegin("pm-level-wording-writer-common", "hooks/pm-session/writer-common.js");
w1("hooks/pm-session/writer-common.js", "change the assignment with /pm-add and /pm-remove.");
caseEnd();

caseBegin("pm-level-wording-quiet-exits", "bin/workflow/lib/next-step/quiet-exits.js");
w1("bin/workflow/lib/next-step/quiet-exits.js", "manage the issue list with /pm-add and /pm-remove.");
caseEnd();

caseBegin("pm-level-wording-block-pm-state-write", "hooks/block-pm-state-write.js");
w1("hooks/block-pm-state-write.js", "Change the assignment with /pm-add or /pm-remove in the PM session");
caseEnd();

caseBegin("pm-level-wording-pm-state-cli", "bin/lib/pm-state/cli.js");
w1("bin/lib/pm-state/cli.js", "remove it from all but one with /pm-remove");
caseEnd();

caseBegin("pm-level-wording-pm-scan", "bin/workflow/lib/workflow-init/phases/pm-scan.js");
w1("bin/workflow/lib/workflow-init/phases/pm-scan.js", "have one PM own them all with /pm-remove and /pm-add");
caseEnd();

caseBegin("pm-level-wording-cli-out-of-range", "bin/lib/pm-state/cli.js");
test("W2 bin/lib/pm-state/cli.js: the out-of-range hint asks the user to type /pm-add", () => {
  const text = fs.readFileSync(path.join(ROOT, "bin", "lib", "pm-state", "cli.js"), "utf8");
  assert.ok(!text.includes(CLI_OLD_ADD), `old phrase remains: ${CLI_OLD_ADD}`);
  const line = codeLines(text).find((l) => l.includes("out-of-range:"));
  assert.ok(line, "the out-of-range hint is gone");
  assert.match(line, /\buser\b[^\n]*\/pm-add/i);
});
caseEnd();
