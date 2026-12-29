"use strict";
// Tests: bin/glossary-promote
// Tags: TL2, bin, glossary, promote, scope:issue-specific
// #3314 part of tests/bin/feat-2529-glossary-promote-atomic.js: an approved row the user already
// applied by hand. Promote keeps its exit codes (a skipped add 0, a blocked redefine / delete 1)
// and writes nothing, and its stderr sends the user to check-glossary-provenance, which judges
// the hand edit. Regression parts (pass before #3314): every exit code, counter and unchanged
// file; only the stderr guidance is new. Holds no case markers.

const { check, eq, ok, DEFS, promote, snapshot, unchanged, counters, session, stageUser, prov } = require("../feat-2529-glossary-promote/lib");

const CHECK = /check-glossary-provenance/;
const BETA = "A hand-applied fixture term.";
const NEW_ALPHA = "The first fixture term, reworded by hand.";

// handApplied(tag, rows, terms) — an approved session whose user.md is hand-edited and staged.
function handApplied(tag, rows, terms) {
  const s = session(tag, rows);
  stageUser(s.repo, terms);
  return Object.assign(s, { before: snapshot(s.repo) });
}
// guides(r, term) — stderr names the term and the check that judges the hand edit.
function guides(r, term) {
  ok(new RegExp(`\\b${term}\\b`).test(r.err), `stderr names ${term}: ${r.err}`);
  ok(CHECK.test(r.err), `stderr points at check-glossary-provenance: ${r.err}`);
}

function addApplied() {
  const s = handApplied("aa-add", [["beta", "user", "add", BETA]], [["alpha", DEFS.alpha], ["beta", BETA], ["omega", DEFS.omega]]);
  const r = promote(s.intent, s.repo);
  check("add already applied: promote exits 0 with ADDED=0 SKIPPED_EXISTING=1 and writes nothing", () => {
    eq(r.code, 0, `exit (${r.all})`);
    eq([counters(r.out).ADDED, counters(r.out).SKIPPED_EXISTING], [0, 1], "ADDED, SKIPPED_EXISTING");
    unchanged(s.repo, s.before);
  });
  check("add already applied: stderr names the skipped term and the check to run", () => guides(r, "beta"));
  check("add already applied: check-glossary-provenance passes the staged hand edit", () => {
    const p = prov(s.repo, s.sid);
    eq(p.code, 0, `exit (${p.all})`);
  });
}

function addWithAnotherDefinition() {
  const s = handApplied("aa-diff", [["beta", "user", "add", BETA]],
    [["alpha", DEFS.alpha], ["beta", "A wording the intent does not hold."], ["omega", DEFS.omega]]);
  const r = promote(s.intent, s.repo);
  check("add applied with another Definition: promote still exits 0 and writes nothing", () => {
    eq(r.code, 0, `exit (${r.all})`);
    unchanged(s.repo, s.before);
  });
  check("add applied with another Definition: stderr names the term and the check to run", () => guides(r, "beta"));
  check("add applied with another Definition: check-glossary-provenance blocks it as definition-mismatch", () => {
    const p = prov(s.repo, s.sid);
    eq(p.code, 1, `exit (${p.all})`);
    ok(/BLOCK: beta add user.*definition-mismatch/.test(p.all), `output: ${p.all}`);
  });
}

function redefineAndDeleteApplied() {
  const CASES = [
    ["redefine", "alpha", ["alpha", "user", "redefine", NEW_ALPHA], [["alpha", NEW_ALPHA], ["omega", DEFS.omega]], "redefine-no-change"],
    ["delete", "omega", ["omega", "user", "delete", ""], [["alpha", DEFS.alpha]], "delete-absent"],
  ];
  for (const [op, term, row, terms, reason] of CASES) {
    const s = handApplied(`aa-${op}`, [row], terms);
    const r = promote(s.intent, s.repo);
    check(`${op} already applied: promote exits 1 with ${reason} and writes nothing`, () => {
      eq(r.code, 1, `exit (${r.all})`);
      ok(r.err.includes(reason), `stderr: ${r.err}`);
      unchanged(s.repo, s.before);
    });
    check(`${op} already applied: stderr names the term and the check to run`, () => guides(r, term));
    check(`${op} already applied: check-glossary-provenance passes the staged hand edit`, () => {
      const p = prov(s.repo, s.sid);
      eq(p.code, 0, `exit (${p.all})`);
    });
  }
}

// One applied redefine stops the whole promotion, so the pending add is not written either.
function appliedAndPendingMixed() {
  const rows = [["alpha", "user", "redefine", NEW_ALPHA], ["beta", "user", "add", BETA]];
  const s = handApplied("aa-mixed", rows, [["alpha", NEW_ALPHA], ["omega", DEFS.omega]]);
  const r = promote(s.intent, s.repo, { beta: "[README.md](../../README.md)" });
  check("applied and pending rows mixed: promote exits 1 and writes neither", () => {
    eq(r.code, 1, `exit (${r.all})`);
    unchanged(s.repo, s.before);
  });
  check("applied and pending rows mixed: stderr says to apply the rest by hand and run the check", () => {
    guides(r, "alpha");
    ok(/hand/i.test(r.err), `stderr: ${r.err}`);
  });
  check("applied and pending rows mixed: once the rest is applied by hand the check passes", () => {
    stageUser(s.repo, [["alpha", NEW_ALPHA], ["beta", BETA], ["omega", DEFS.omega]]);
    const p = prov(s.repo, s.sid);
    eq(p.code, 0, `exit (${p.all})`);
  });
}

module.exports = { addApplied, addWithAnotherDefinition, redefineAndDeleteApplied, appliedAndPendingMixed };
