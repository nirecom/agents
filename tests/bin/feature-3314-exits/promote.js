"use strict";
// tests/bin/feature-3314-exits/promote.js
// #3314 S2: glossary-promote stops on rows the user has not approved. Rows not applied yet end in a
// successful promote; rows already applied by hand end in check-glossary-provenance, because promote
// skips or refuses them and only points there.
const assert = require("node:assert");
const X = require("./scene");
const RE = require("./reapprove");
const { runExits, returnsToOrigin } = require("./run-cells");

const base = X.entry(X.TERM, X.DEF.old);
const addRow = X.row("add", X.FRESH, X.DEF.fresh);

async function stopped(situation, rows, applied) {
  const s = await X.open({ situation, origin: "review_docs" });
  if (applied) X.stage(s, X.GLOSSARY, applied);
  RE.revise(s, rows);
  return s;
}

async function unapplied(situation) {
  const s = await stopped(situation, [addRow]);
  const before = await X.promote(s, X.FRESH);
  assert.notStrictEqual(before.code, 0, `promote passed rows nobody approved; ${X.show(before)}`);
  await RE.reapprove(s);
  const r = await X.promote(s, X.FRESH);
  assert.strictEqual(r.code, 0, `promote after the re-approval; ${X.show(r)}`);
  assert.match(r.out, /ADDED=1\b/, `promote added no term; ${X.show(r)}`);
  assert.ok(X.readRel(s, X.GLOSSARY).includes(`### ${X.FRESH}`), "the term is not in the glossary file");
  await returnsToOrigin(s);
}

// applied(row, glossary, judge): the glossary was edited by hand; judge reads promote's answer.
const applied = (row, glossary, judge) => async (situation) => {
  const s = await stopped(situation, [row], glossary);
  const unapproved = await X.provenance(s);
  assert.strictEqual(unapproved.code, 1, `the check passed rows nobody approved; ${X.show(unapproved)}`);
  await RE.reapprove(s);
  const p = await X.promote(s, row === addRow ? X.FRESH : null);
  judge(p);
  assert.strictEqual(X.readRel(s, X.GLOSSARY), glossary, "promote changed a file whose rows were applied already");
  const done = await X.provenance(s);
  assert.strictEqual(done.code, 0, `the end of this exit is check-glossary-provenance; ${X.show(done)}`);
  await returnsToOrigin(s);
  assert.match(p.err, /check-glossary-provenance/, `promote does not point to the check that ends this exit; ${X.show(p)}`);
};
const refused = (code) => (p) => {
  assert.strictEqual(p.code, 1, `promote on an applied row; ${X.show(p)}`);
  assert.ok(p.all.includes(code), `promote does not say ${code}; ${X.show(p)}`);
};

runExits({
  "promote unapplied row": unapplied,
  "promote applied add": applied(addRow, X.userGlossary(base, X.entry(X.FRESH, X.DEF.fresh)), (p) => {
    assert.strictEqual(p.code, 0, `promote on an applied add; ${X.show(p)}`);
    assert.match(p.out, /ADDED=0\b/, X.show(p));
    assert.match(p.out, /SKIPPED_EXISTING=1\b/, X.show(p));
  }),
  "promote applied redefine": applied(X.row("redefine", X.TERM, X.DEF.redefined),
    X.userGlossary(X.entry(X.TERM, X.DEF.redefined)), refused("redefine-no-change")),
  "promote applied delete": applied(X.row("delete", X.TERM), X.userGlossary(), refused("delete-absent")),
});
