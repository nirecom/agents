"use strict";
// S9 store cases of tests/bin/feature-3328-qcd-kpi-daily.js (No case markers: the entry wraps each exported
// function in caseBegin/caseEnd). Assumed API of bin/lib/qcd-kpi/daily/store.js: storePath() ->
// <resolveLogDir()>/qcd-kpi-daily.jsonl; append(rows); read() -> {rows (the last row per (kpi, sub, day)), corrupt
// (count of unparsable lines)}; compactIfNeeded() -> true when it rewrote the file (lines > 2 x keys).
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../feature-3228-qcd-kpi/fixture");
const D = require("./world");

const ST = F.load("bin/lib/qcd-kpi/daily/store.js");
const row = (day, value, over = {}) => Object.assign({ kpi: "D-OIS", sub: "in", day, value, status: "measured",
  tz: "Asia/Tokyo", computed_at: D.NOW.toISOString() }, over);
const valueOf = (rows, kpi, sub, day) => (rows.find((r) => r.kpi === kpi && r.sub === sub && r.day === day) || {}).value;
const writeRaw = (lines) => { fs.mkdirSync(path.dirname(D.STORE), { recursive: true }); fs.writeFileSync(D.STORE, lines.join("\n") + "\n"); };

module.exports = () => ({
  appendAndLastWins() {
    test("3328 S9: the store lives in the log dir and read takes the last row per (kpi, sub, day)", () => {
      D.reset();
      assert.strictEqual(path.resolve(ST.storePath()), path.resolve(D.STORE));
      ST.append([row("2026-12-01", 1), row("2026-12-02", 2), row("2026-12-01", 1, { sub: "out" })]);
      ST.append([row("2026-12-01", 5)]);
      const { rows, corrupt } = ST.read();
      assert.strictEqual(corrupt, 0);
      assert.strictEqual(rows.length, 3);
      assert.deepStrictEqual([valueOf(rows, "D-OIS", "in", "2026-12-01"), valueOf(rows, "D-OIS", "in", "2026-12-02"),
        valueOf(rows, "D-OIS", "out", "2026-12-01")], [5, 2, 1]);
      assert.strictEqual(D.storeLines().length, 4, "append only adds lines");
    });
    test("3328 S9 malformed: a corrupt line is counted and skipped; the other rows still read", () => {
      D.reset();
      writeRaw([JSON.stringify(row("2026-12-01", 1)), "{not json", JSON.stringify(row("2026-12-02", 2))]);
      const { rows, corrupt } = ST.read();
      assert.strictEqual(corrupt, 1);
      assert.deepStrictEqual(rows.map((r) => r.day).sort(), ["2026-12-01", "2026-12-02"]);
    });
    test("3328 S9 boundary: a missing store reads as no rows", () => {
      D.reset();
      assert.deepStrictEqual(ST.read(), { rows: [], corrupt: 0 });
    });
  },

  compaction() {
    test("3328 S9: compaction runs only above 2 lines per key and keeps every key's last value", () => {
      D.reset();
      ST.append([row("2026-12-01", 1), row("2026-12-02", 1)]);
      ST.append([row("2026-12-01", 2), row("2026-12-02", 2)]);
      assert.strictEqual(ST.compactIfNeeded(), false, "4 lines for 2 keys is not above 2 x keys");
      assert.strictEqual(D.storeLines().length, 4);
      ST.append([row("2026-12-01", 3)]);
      const before = ST.read().rows;
      assert.strictEqual(ST.compactIfNeeded(), true, "5 lines for 2 keys is above 2 x keys");
      assert.strictEqual(D.storeLines().length, 2);
      assert.deepStrictEqual(ST.read().rows.slice().sort((a, b) => a.day.localeCompare(b.day)),
        before.slice().sort((a, b) => a.day.localeCompare(b.day)));
      const left = fs.readdirSync(path.dirname(D.STORE)).filter((f) => f !== path.basename(D.STORE));
      assert.deepStrictEqual(left, [], "no temp file is left behind");
    });
    test("3328 S9: compaction keeps unrestorable and missing keys", () => {
      D.reset();
      ST.append([row("2026-11-01", null, { status: "unrestorable" }), row("2026-11-02", null, { status: "missing" })]);
      ST.append([row("2026-11-02", null, { status: "missing" }), row("2026-11-02", null, { status: "missing" }), row("2026-11-02", 4)]);
      assert.strictEqual(ST.compactIfNeeded(), true);
      const rows = ST.read().rows;
      assert.deepStrictEqual(rows.map((r) => [r.day, r.status]).sort(), [["2026-11-01", "unrestorable"], ["2026-11-02", "measured"]]);
    });
  },

  noRotation() {
    test("3328 S9: the store never rotates — past the rotating log's 1 MiB the oldest day is still read", () => {
      D.reset();
      const lines = [];
      for (let i = 0; i < 9000; i++) lines.push(JSON.stringify(row(D.addDays("2001-01-01", i), i % 7)));
      writeRaw(lines);
      assert.ok(fs.statSync(D.STORE).size > 1048576, "fixture is past the 1 MiB rotation size");
      ST.append([row("2026-12-01", 9)]);
      const names = fs.readdirSync(path.dirname(D.STORE));
      assert.ok(!names.some((n) => /qcd-kpi-daily\.jsonl\.\d+$/.test(n)), `rotated generations: ${names.join(",")}`);
      const rows = ST.read().rows;
      assert.strictEqual(valueOf(rows, "D-OIS", "in", "2001-01-01"), 0);
      assert.strictEqual(rows.length, 9001);
    });
  },
});
