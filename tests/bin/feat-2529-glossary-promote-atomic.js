#!/usr/bin/env node
"use strict";
// Tests: bin/glossary-promote
// Tags: TL1, TL2, bin, glossary, promote, atomic-write, scope:issue-specific
// #2529 review fix: glossary-promote writes every changed file to a sibling temp first and renames
// them into place only after all temp writes succeeded; a failure removes the temps and leaves the
// originals untouched. writeAll runs in-process with an injected io; the CLI run checks that a
// two-file promotion leaves no temp behind. Split from feat-2529-glossary-promote.js for the
// per-file time budget; same fixture library.

const fs = require("fs");
const path = require("path");
const { after, test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const { noNewFailures } = require("../lib/case-verdict");
const L = require("./feat-2529-glossary-promote/lib");

const { check, eq, ok, mod, DEFS } = L;
const fails = () => L.totals.failed;
after(() => process.stdout.write(`Total: ${L.totals.passed} passed, ${L.totals.failed} failed\n`));
const promoteMod = () => mod("bin/glossary-promote");
const DIR = "docs/glossary";

const leftovers = (repo) => fs.readdirSync(path.join(repo, DIR)).filter((n) => n.endsWith(".promote-tmp"));
const newTexts = () => new Map([[L.FILES[0], "# user NEW\n"], [L.FILES[1], "# internal NEW\n"]]);

// failingIo(op, nth) — real fs, except the nth call of `op` throws.
function failingIo(op, nth) {
  let calls = 0;
  return Object.assign({}, fs, {
    [op]: (...args) => {
      calls += 1;
      if (calls === nth) throw Object.assign(new Error(`injected ${op} failure`), { code: "EINJECT" });
      return fs[op](...args);
    },
  });
}

function failureLeavesOriginals(label, io) {
  check(`${label}: writeAll throws, originals untouched, no temp left`, () => {
    const repo = L.mkRepo(`atomic-${label}`);
    const before = L.snapshot(repo);
    let thrown = null;
    try { promoteMod().writeAll(repo, L.FILES.slice(), newTexts(), io); } catch (e) { thrown = e; }
    ok(thrown && thrown.code === "EINJECT", `want the injected error, got ${thrown && thrown.message}`);
    L.unchanged(repo, before);
    eq(leftovers(repo), [], "temp files");
  });
}

caseBegin("promote-atomic-temp-write-failure-leaves-originals", "bin/glossary-promote");
test("promote-atomic-temp-write-failure-leaves-originals", () => noNewFailures(fails, () => {
  failureLeavesOriginals("second-temp-write", failingIo("writeFileSync", 2));
  failureLeavesOriginals("first-temp-write", failingIo("writeFileSync", 1));
}));
caseEnd();

caseBegin("promote-atomic-renames-only-after-every-temp-write", "bin/glossary-promote");
test("promote-atomic-renames-only-after-every-temp-write", () => noNewFailures(fails, () => {
  check("writeAll writes no destination until every temp is written", () => {
    const repo = L.mkRepo("atomic-order");
    const before = L.snapshot(repo);
    const seen = [];
    const io = Object.assign({}, fs, {
      writeFileSync: (p, t) => { seen.push(["write", L.snapshot(repo)]); return fs.writeFileSync(p, t); },
      renameSync: (a, b) => { seen.push(["rename", null]); return fs.renameSync(a, b); },
    });
    promoteMod().writeAll(repo, L.FILES.slice(), newTexts(), io);
    eq(seen.map((s) => s[0]), ["write", "write", "rename", "rename"], "call order");
    for (const [kind, snap] of seen) if (kind === "write") eq(snap, before, "originals during the temp writes");
    eq(L.snapshot(repo), ["# user NEW\n", "# internal NEW\n"], "files after writeAll");
    eq(leftovers(repo), [], "temp files");
  });
  failureLeavesOriginals("first-rename", failingIo("renameSync", 1));
}));
caseEnd();

caseBegin("promote-atomic-cli-two-file-promotion-leaves-no-temp", "bin/glossary-promote");
test("promote-atomic-cli-two-file-promotion-leaves-no-temp", () => noNewFailures(fails, () => {
  check("a promotion changing user and internal writes both and leaves no temp", () => {
    const ROWS = [["beta", "user", "add", "A fresh fixture term."], ["lima", "internal", "add", "A new internal term."]];
    const s = L.session("atomic-cli", ROWS);
    const r = L.promote(s.intent, s.repo, L.relatedFor(ROWS));
    eq(r.code, 0, `exit (${r.all})`);
    eq(L.userTerms(s.repo).beta, "A fresh fixture term.", "user beta");
    eq(L.internalTerms(s.repo).lima, "A new internal term.", "internal lima");
    eq(L.userTerms(s.repo).alpha, DEFS.alpha, "user alpha kept");
    eq(leftovers(s.repo), [], "temp files");
  });
}));
caseEnd();

// #2962: the --related pairs of a promotion (part: feat-2529-glossary-promote/related.js).
const related = require("./feat-2529-glossary-promote/related");

caseBegin("#2962 promote writes each --related link into the new entry", "bin/glossary-promote");
test("#2962 promote writes each --related link into the new entry", () => noNewFailures(fails, related.writesLink));
caseEnd();

caseBegin("#2962 an add without --related stops promote before any write", "bin/glossary-promote");
test("#2962 an add without --related stops promote before any write", () => noNewFailures(fails, related.missingRelated));
caseEnd();

caseBegin("#2962 a --related link of the wrong form stops promote", "bin/glossary-promote");
test("#2962 a --related link of the wrong form stops promote", () => noNewFailures(fails, related.malformedLink));
caseEnd();

caseBegin("#2962 a redefine keeps the existing Related line", "bin/glossary-promote");
test("#2962 a redefine keeps the existing Related line", () => noNewFailures(fails, related.redefineKeepsRelated));
caseEnd();

caseBegin("#2962 malformed --related pairs are usage (exit 2)", "bin/glossary-promote");
test("#2962 malformed --related pairs are usage (exit 2)", () => noNewFailures(fails, related.usage));
caseEnd();

caseBegin("#2962 a --related term matches its add row case-insensitively", "bin/glossary-promote");
test("#2962 a --related term matches its add row case-insensitively", () => noNewFailures(fails, related.caseInsensitiveTerm));
caseEnd();

// #2969: --translated-definitions (part: feat-2529-glossary-promote-atomic/translated-definitions.js).
const translated = require("./feat-2529-glossary-promote-atomic/translated-definitions");

caseBegin("#2969 promote writes each translated Definition and the intent wording for the rest", "bin/glossary-promote");
test("#2969 promote writes each translated Definition and the intent wording for the rest", () => noNewFailures(fails, translated.writesTranslations));
caseEnd();

caseBegin("#2969 a same-language promotion without the option is unchanged", "bin/glossary-promote");
test("#2969 a same-language promotion without the option is unchanged", () => noNewFailures(fails, translated.sameLanguageUnchanged));
caseEnd();

caseBegin("#2969 a malformed --translated-definitions use is usage (exit 2) before any write", "bin/glossary-promote");
test("#2969 a malformed --translated-definitions use is usage (exit 2) before any write", () => noNewFailures(fails, translated.usageErrors));
caseEnd();

caseBegin("#2969 a translation holding : | backticks, a quote or a backslash is written verbatim and passes the commit check", "bin/glossary-promote");
test("#2969 a translation holding : | backticks, a quote or a backslash is written verbatim and passes the commit check", () => noNewFailures(fails, translated.metacharTranslations));
caseEnd();

caseBegin("#2969 an empty JSON object promotes every row in the intent wording", "bin/glossary-promote");
test("#2969 an empty JSON object promotes every row in the intent wording", () => noNewFailures(fails, translated.emptyObject));
caseEnd();

caseBegin("#2969 prototype-named keys in the translation file are refused unless a row holds the term", "bin/glossary-promote");
test("#2969 prototype-named keys in the translation file are refused unless a row holds the term", () => noNewFailures(fails, translated.hostileKeys));
caseEnd();

// #3314: rows already applied by hand (part: feat-2529-glossary-promote-atomic/already-applied.js).
const applied = require("./feat-2529-glossary-promote-atomic/already-applied");

caseBegin("#3314 an add already applied by hand is skipped and sent to the provenance check", "bin/glossary-promote");
test("#3314 an add already applied by hand is skipped and sent to the provenance check", () => noNewFailures(fails, applied.addApplied));
caseEnd();

caseBegin("#3314 a skipped add with another Definition is caught by the provenance check", "bin/glossary-promote");
test("#3314 a skipped add with another Definition is caught by the provenance check", () => noNewFailures(fails, applied.addWithAnotherDefinition));
caseEnd();

caseBegin("#3314 a redefine or delete already applied by hand is sent to the provenance check", "bin/glossary-promote");
test("#3314 a redefine or delete already applied by hand is sent to the provenance check", () => noNewFailures(fails, applied.redefineAndDeleteApplied));
caseEnd();

caseBegin("#3314 applied and pending rows mixed: the rest is applied by hand", "bin/glossary-promote");
test("#3314 applied and pending rows mixed: the rest is applied by hand", () => noNewFailures(fails, applied.appliedAndPendingMixed));
caseEnd();
