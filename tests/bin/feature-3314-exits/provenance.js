"use strict";
// tests/bin/feature-3314-exits/provenance.js
// #3314 S2: check-glossary-provenance stops at review_docs; the rows written into the intent count only
// after the re-approval, and then the same check exits 0. Regression cases: they pass before S2 too.
const assert = require("node:assert");
const X = require("./scene");
const RE = require("./reapprove");
const { runExits, returnsToOrigin } = require("./run-cells");

const base = X.entry(X.TERM, X.DEF.old);
const ROWS = {
  "provenance add": {
    glossary: X.userGlossary(base, X.entry(X.FRESH, X.DEF.fresh)), after: [X.row("add", X.FRESH, X.DEF.fresh)],
  },
  "provenance redefine": {
    glossary: X.userGlossary(X.entry(X.TERM, X.DEF.redefined)), after: [X.row("redefine", X.TERM, X.DEF.redefined)],
  },
  "provenance delete": { glossary: X.userGlossary(), after: [X.row("delete", X.TERM)] },
  "provenance changed after approval": {
    glossary: X.userGlossary(base, X.entry(X.FRESH, X.DEF.changed)), before: [X.row("add", X.FRESH, X.DEF.fresh)],
    after: [X.row("add", X.FRESH, X.DEF.changed)],
  },
};

const exitOf = (c) => async (situation) => {
  const s = await X.open({ situation, origin: "review_docs", rows: c.before });
  X.stage(s, X.GLOSSARY, c.glossary);
  const stopped = await X.provenance(s);
  assert.strictEqual(stopped.code, 1, `the change is not in the approved intent; ${X.show(stopped)}`);
  RE.revise(s, c.after);
  const unapproved = await X.provenance(s);
  assert.strictEqual(unapproved.code, 1, `rows written after the approval count for nothing; ${X.show(unapproved)}`);
  await RE.reapprove(s);
  const done = await X.provenance(s);
  assert.strictEqual(done.code, 0, `the check after the re-approval; ${X.show(done)}`);
  await returnsToOrigin(s);
};

runExits(Object.fromEntries(Object.entries(ROWS).map(([name, c]) => [name, exitOf(c)])));
