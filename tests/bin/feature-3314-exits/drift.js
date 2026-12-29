"use strict";
// tests/bin/feature-3314-exits/drift.js
// #3314 S2: check-glossary-drift stops at review_docs on a variant spelling. Fixing the text resolves the
// record at once; writing the spelling into the intent resolves it only after the re-approval.
const assert = require("node:assert");
const X = require("./scene");
const RE = require("./reapprove");
const { runExits, returnsToOrigin } = require("./run-cells");

const DOC = "docs/guide.md";
const guide = (word) => `# Guide\n\nHere each ${word} is checked.\n`;

async function stopped(situation) {
  const s = await X.open({ situation, origin: "review_docs" });
  X.stage(s, DOC, guide(X.VARIANT));
  const r = await X.drift(s, "review_docs");
  assert.strictEqual(r.code, 1, `the variant is reported; ${X.show(r)}`);
  assert.match(r.all, new RegExp(`"${X.VARIANT}" -> "${X.TERM}"`), X.show(r));
  return s;
}
async function resolved(s) {
  const r = await X.drift(s, "review_docs");
  assert.strictEqual(r.code, 0, `the drift check after the exit; ${X.show(r)}`);
  assert.match(r.all, /recorded glossary_check for review_docs \(0 open\)/, X.show(r));
  await returnsToOrigin(s);
}

runExits({
  "drift fix the text": async (situation) => {
    const s = await stopped(situation);
    X.stage(s, DOC, guide(X.TERM));
    await resolved(s);
  },
  "drift write into intent": async (situation) => {
    const s = await stopped(situation);
    RE.revise(s, [X.row("add", X.VARIANT, "The name of a field in the fixture.", "session")]);
    const early = await X.drift(s, "review_docs");
    await RE.reapprove(s);
    await resolved(s);
    assert.strictEqual(early.code, 1, `a row nobody approved resolved the finding; ${X.show(early)}`);
    assert.match(early.all, /intent-glossary-unapproved/, X.show(early));
  },
});
