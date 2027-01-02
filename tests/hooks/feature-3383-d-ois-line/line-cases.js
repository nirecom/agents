"use strict";
// The D-OIS line itself and measurementExpected, for tests/hooks/feature-3383-d-ois-line.js (#3383).
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("./fixture");

const { dOis, failed, LINE, T, clock } = F;
// lang-check: ignore -- the Japanese reference label is the existing user-facing label (functional data).
const REFERENCE = { english: "reference", japanese: "参考値" };
const PROMOTED = { ...LINE, promoted: true, since: "2026-12-14T03:00:00.000Z" };
const REF = { ...LINE, reference: true };
const has = (text, ...parts) => parts.forEach((p) => assert.ok(text.includes(p), `${JSON.stringify(p)} in ${text}`));
const lacks = (text, re) => assert.ok(!re.test(text), `no ${re} in ${text}`);
const VERDICT = /\b(over|within target|HARD|WARN)\b/;

function relationCases() {
  const TABLE = [
    ["a WARN", { warn: LINE }, "over WARN"],
    ["a HARD", { warn: LINE, hard: LINE }, "over HARD"],
    ["a WARN promoted to HARD", { warn: PROMOTED }, "over HARD (WARN since 2026-12-14)"],
  ];
  for (const lang of ["english", "japanese"]) {
    test(`${lang}: a normal value shows the value and the local time, and no broken line`, () => {
      const text = F.line(F.host({ rows: [dOis()] }), lang);
      has(text, "3.7", clock(T(9)));
      lacks(text, new RegExp(F.utcClock(T(9))));
      lacks(text, /\b(HARD|WARN)\b/);
      if (lang === "english") has(text, "within target");
    });
    for (const [name, over, want] of TABLE) {
      test(`${lang}: ${name} is shown as "${want}"`, () => {
        const text = F.line(F.host({ rows: [dOis(over)] }), lang);
        has(text, "3.7", clock(T(9)), want);
        lacks(text, new RegExp(REFERENCE[lang]));
        lacks(text, /within target/);
      });
    }
    test(`${lang}: a reference WARN carries the reference label`, () => {
      has(F.line(F.host({ rows: [dOis({ warn: REF })] }), lang), "over WARN", REFERENCE[lang]);
    });
  }
}

function valueCases() {
  for (const lang of ["english", "japanese"]) {
    test(`${lang}: the last value stays when a later run had none, with the later time and reason`, () => {
      const text = F.line(F.host({ rows: [dOis({ value: 9.9, measured_at: T(20) }), dOis({ warn: LINE }), failed()] }), lang);
      has(text, "3.7", clock(T(9)), "over WARN", clock(T(2)), "fixture-gh-failed");
      lacks(text, /9\.9/);
    });
    test(`${lang}: no value ever shows no relation to a line, and the reason`, () => {
      const text = F.line(F.host({ rows: [failed()] }), lang);
      has(text, "fixture-gh-failed");
      lacks(text, VERDICT);
      lacks(text, /\bnull\b|undefined|NaN/);
    });
    test(`${lang}: a value over 48 hours old is shown as old, without its relation`, () => {
      const old = T(48);
      const text = F.line(F.host({ rows: [dOis({ measured_at: old, hard: LINE })] }), lang);
      has(text, "3.7", clock(old));
      lacks(text, VERDICT);
      if (lang === "english") assert.match(text, /\b(old|older|stale)\b/i);
    });
    test(`${lang}: a value just under 48 hours old still shows its relation`, () => {
      has(F.line(F.host({ rows: [dOis({ measured_at: T(47), hard: LINE })] }), lang), "3.7", "over HARD");
    });
    test(`${lang}: no ledger, no D-OIS row and an unreadable ledger each give one line without a verdict`, () => {
      const h = F.host({ rows: [dOis()] });
      F.unreadable(h);
      const broken = F.line(h, lang);
      const none = F.line(F.host({ rows: null }), lang);
      const others = F.line(F.host({ rows: [F.K.ledgerRow({ kpi_id: "X1", hard: LINE, measured_at: T(9) })] }), lang);
      for (const text of [broken, none, others]) lacks(text, VERDICT);
      assert.notStrictEqual(broken, none, "an unreadable ledger is not shown as a missing one");
    });
  }
  test("a value of zero is a value", () => {
    const text = F.line(F.host({ rows: [dOis({ value: 0 })] }));
    assert.match(text, /D-OIS.*\b0\b/);
    has(text, "within target");
  });
  test("a cut last ledger line does not hide the value before it", () => {
    has(F.line(F.host({ rows: [dOis({ hard: LINE }), '{"kpi_id":"D-OIS","sta'] })), "3.7", "over HARD");
  });
}

function expectedCases() {
  const TABLE = [
    ["this PC in charge", {}, null, true],
    ["another PC in charge", { lastRead: "other" }, null, false],
    ["another PC in charge, with a PM here", { lastRead: "other" }, {}, false],
    ["uninstalled", { uninstalled: true }, null, false],
    ["RUN_QCD_KPI off", { keys: { RUN_QCD_KPI: "off" } }, null, false],
    ["RUN_AUDIT_TEST_DEBT off", { keys: { RUN_AUDIT_TEST_DEBT: "off" } }, null, true],
    ["an empty record and a PM of the repo", { lastRead: "empty" }, {}, true],
    ["an empty record and no PM", { lastRead: "empty" }, null, false],
    ["an empty record and a PM of another repo", { lastRead: "empty" }, { repo: "o/other" }, false],
    ["an empty record and an ended PM", { lastRead: "empty" }, { archived: T(3) }, false],
    ["no last read and a PM of the repo", { lastRead: null }, {}, true],
    ["no last read and no PM", { lastRead: null }, null, false],
  ];
  const ask = (h, extra) => F.probe(h, { call: "expected", repoDir: h.root }, extra);
  for (const [name, o, pm, want] of TABLE) {
    test(`measurementExpected: ${name} -> ${want}`, () => {
      const h = F.host({ rows: null, ...o });
      if (pm) F.seedPm(h, pm);
      const r = ask(h);
      assert.strictEqual(r.expected, want);
      if (!want) assert.ok(typeof r.reason === "string" && r.reason !== "", "a reason says why not");
    });
  }
  test("measurementExpected: an unreadable uninstall mark counts as uninstalled", () => {
    const h = F.host({ rows: null });
    fs.writeFileSync(path.join(h.home, ".agents", "cron-jobs", "uninstalled.json"), "{ broken");
    assert.strictEqual(ask(h).expected, false);
  });
  const IDENTIFIER = [
    ["not JSON", (file) => fs.writeFileSync(file, "{ broken"), true],
    ["without a UUID", (file) => fs.writeFileSync(file, '{"v":1,"id":"not-a-uuid"}'), true],
    ["not there yet", (file) => fs.rmSync(file), false],
  ];
  for (const [name, spoil, want] of IDENTIFIER) {
    test(`measurementExpected: another PC in charge and the identifier of this PC ${name} -> ${want}`, () => {
      const h = F.host({ rows: null, lastRead: "other" });
      spoil(path.join(h.home, ".agents", "cron-jobs", "pc-identifier.json"));
      assert.strictEqual(ask(h).expected, want);
    });
  }
  test("measurementExpected: RUN_QCD_KPI of the starting environment wins over .env", () => {
    assert.strictEqual(ask(F.host({ rows: null }), { RUN_QCD_KPI: "off" }).expected, false);
    assert.strictEqual(ask(F.host({ rows: null, keys: { RUN_QCD_KPI: "off" } }), { RUN_QCD_KPI: "on" }).expected, true);
  });
}

module.exports = { relationCases, valueCases, expectedCases };
