"use strict";
// Byte-cap and omitted-line cases of tests/hooks/feature-3228-qcd-kpi-inject.js (No case markers: the dispatcher wraps
// each exported function in caseBegin/caseEnd). #3331: a detail line dropped by the cap leaves its id, kind, owner and
// full ledger time in the `omitted:` line, whose bytes count in the cap.
// lang-check: ignore -- multibyte fixture data for byte counting.
const { test } = require("node:test");
const assert = require("node:assert");
const F = require("../../bin/feature-3228-qcd-kpi/fixture");
const { shippedSets } = require("../../../bin/lib/qcd-kpi/set");
const { omittedOf, checkCover, checkPartial } = require("./omitted-line");

const MAX = 2048;
const NO_CAP = 1000000;
const bytes = (s) => Buffer.byteLength(String(s), "utf8");
const broke = (terms, reference = false) => ({ breached: true, terms, reference });
const at = (i) => `2026-12-05T02:${String(i).padStart(2, "0")}:07.123Z`;
const fresh = at(0);
// rowOf(kind, i, over) -> a broken row with its own owner and time; kind HARD, WARN or REF (a reference HARD line).
const rowOf = (kind, i, over) => F.ledgerRow(Object.assign({ kpi_id: `${kind}-${i}`, unit: "h", value: 99999, priority: i, owner_pm: `pm-owner${kind.toLowerCase()}${i}`, measured_at: at(i) },
  kind === "WARN" ? { warn: broke(["ratio"]) } : { hard: broke(["abs"], kind === "REF") }, over));
const wanted = (rows) => rows.map((r) => ({ id: r.kpi_id, kind: r.hard && r.hard.breached ? "HARD" : "WARN", owner: r.owner_pm, at: r.measured_at }));
const many = (kind, n, from = 0) => Array.from({ length: n }, (_, i) => rowOf(kind, from + i));

// cases({block}) -> one function per case; block(rows, env, opts) renders at the dispatcher's NOW in a child.
module.exports = function cases({ block }) {
  const render = (rows, opts, env) => block(rows, env, opts);

  function cap() {
    // Each row has its own owner and time, so a row named with another row's facts shows.
    const long = (id, priority, i = 0) => F.ledgerRow({ kpi_id: id, unit: "h", value: 99999, priority, owner_pm: `pm-longowner-${id}`, measured_at: at(i), hard: broke(["abs"]) });
    const MIXED = [...Array.from({ length: 30 }, (_, i) => long(`L${i}`, 9, i)), ...Array.from({ length: 30 }, (_, i) => long(`M${i}`, 5, 29 + i)), long("H0", 1, 59)];
    const shown = (out, p) => out.split("\n").filter((l) => new RegExp(`^${p}\\d+ `).test(l)).length;
    test("3228 S8: many broken rows still fit 2048 bytes and keep the header", () => {
      const out = render(Array.from({ length: 60 }, (_, i) => long(`Z${i}`, 3)));
      assert.ok(bytes(out) <= MAX, `${bytes(out)} bytes`);
      assert.ok(out.startsWith("[qcd-kpi"), out.slice(0, 80));
      assert.match(out, /^Z0 HARD/m);
    });
    test("3228 S8: over 2048 bytes the high-priority row stays", () => {
      const out = render(MIXED);
      assert.ok(bytes(out) <= MAX, `${bytes(out)} bytes`);
      assert.match(out, /^H0 HARD/m);
    });
    test("3228 S8: over 2048 bytes the lowest-priority rows drop first", () => {
      const out = render(MIXED);
      assert.ok(shown(out, "L") + shown(out, "M") < 60, "nothing was dropped");
      if (shown(out, "L") > 0) assert.strictEqual(shown(out, "M"), 30, out);
    });
    test("3228 S8 (#3331 omitted line): over 2048 bytes every dropped row is named as the ledger has it, or counted", () => {
      const { more } = checkPartial(render(MIXED), wanted(MIXED), "61 rows");
      assert.ok(more > 0, "fixture: 61 names do not fit 2048 bytes");
    });
    test("3331: when the names fit the default cap, every dropped row is named and none is only counted", () => {
      // 28 names take most of the 2048 bytes, so a line cut at a smaller size of its own counts some of them.
      const rows = [...many("HARD", 8), ...many("WARN", 20, 10)];
      const out = render(rows);
      assert.ok(bytes(out) <= MAX, `${bytes(out)} bytes`);
      const { omitted, details } = checkCover(out, wanted(rows), "28 rows");
      assert.ok(omitted.length > details.length && details.length > 0, out);
    });
  }

  function unmeasuredCount() {
    // Many unmeasured rows with long reasons and many broken rows: the `unmeasured:` line survives the cap with
    // whole leading ids and a `+N more` suffix, so the total count is still readable.
    const LONG = "gh failed: HTTP 502 Bad Gateway while fetching the merged pull requests of the window";
    const BROKEN = Array.from({ length: 40 }, (_, i) => F.ledgerRow({ kpi_id: `B${i}`, unit: "h", value: 99999, priority: 3, owner_pm: `pm-longowner-B${i}`, measured_at: at(i), hard: broke(["abs"]) }));
    const ROWS = [...Array.from({ length: 40 }, (_, i) => F.ledgerRow({ kpi_id: `U${i}`, status: "unmeasured", value: null, reason: LONG, measured_at: fresh })), ...BROKEN];
    test("3228 C6: over 2048 bytes the `unmeasured:` line stays, with whole ids and `+N more`", () => {
      const out = render(ROWS);
      assert.ok(bytes(out) <= MAX, `${bytes(out)} bytes`);
      const line = out.split("\n").find((l) => l.startsWith("unmeasured:"));
      assert.ok(line, out);
      const m = line.match(/, \+(\d+) more$/) || line.match(/^unmeasured: \+(\d+) more$/);
      assert.ok(m, line);
      const ids = line.replace(/^unmeasured: /, "").split(", ").filter((x) => !/^\+\d+ more$/.test(x));
      assert.ok(ids.length > 0, line);
      for (const id of ids) assert.match(id, /^U\d+\(gh failed: HTTP 502 .*window\)$/, `cut mid-id: ${id}`);
      assert.strictEqual(ids.length + Number(m[1]), 40, line);
    });
    test("3228 C6: the broken rows still get the room the `unmeasured:` line leaves", () => {
      assert.match(render(ROWS), /^B0 HARD/m);
    });
    test("3331: next to a cut `unmeasured:` line the omitted line still names or counts every dropped row", () => {
      checkPartial(render(ROWS), wanted(BROKEN), "40 broken rows");
    });
  }

  function omittedLine() {
    const ROWS = [...many("HARD", 3), ...many("WARN", 6, 10)];
    test("3331: rows dropped by the cap leave id, kind, owner and full ledger time in the omitted line", () => {
      const out = render(ROWS, { maxBytes: 900 });
      assert.ok(bytes(out) <= 900, `${bytes(out)} bytes`);
      const { omitted, details } = checkCover(out, wanted(ROWS), "cap 900");
      assert.ok(omitted.length > 0 && details.length > 0, out);
    });
    test("3331: a dropped HARD row is named HARD", () => {
      const rows = many("HARD", 8);
      const { omitted } = checkCover(render(rows, { maxBytes: 800 }), wanted(rows), "cap 800");
      assert.ok(omitted.length > 0 && omitted.every((x) => x.kind === "HARD"), JSON.stringify(omitted));
    });
    test("3331: a detail line shows the full ledger time, not the date alone", () => {
      const out = render(ROWS, { maxBytes: NO_CAP });
      assert.strictEqual(checkCover(out, wanted(ROWS), "no cap").details.length, ROWS.length, out);
      for (const r of ROWS) assert.ok(out.includes(` measured=${r.measured_at}`), `${r.kpi_id}: ${out}`);
    });
    test("3331: nothing dropped -> no omitted line, broken rows or not", () => {
      assert.strictEqual(omittedOf(render(ROWS, { maxBytes: NO_CAP })), null);
      assert.strictEqual(omittedOf(render(many("WARN", 1))), null);
      assert.ok(!String(render([F.ledgerRow({ kpi_id: "OK-1", measured_at: fresh })])).includes("omitted:"));
    });
  }

  // paddedTo(size, unit) -> rows whose uncut block is exactly size bytes, by growing one row's term.
  function paddedTo(size, unit) {
    const rows = (pad) => many("HARD", 4).concat(many("WARN", 9, 10)).map((r, i) => Object.assign(r, { unit }, i === 0 ? { hard: broke([`abs${"x".repeat(pad)}`]) } : {}));
    const pad = size - bytes(render(rows(0), { maxBytes: NO_CAP }));
    assert.ok(pad >= 0, `fixture: the rows are ${-pad} bytes over ${size} before padding`);
    return rows(pad);
  }
  function boundary() {
    for (const [name, unit] of [["ASCII", "h"], ["multibyte", "件"]]) {
      test(`3331: ${name} block of exactly 2048 bytes is whole, with no omitted line`, () => {
        const rows = paddedTo(MAX, unit);
        const out = render(rows);
        assert.strictEqual(bytes(out), MAX);
        if (unit !== "h") assert.ok(out.length < MAX, "fixture: the block has multibyte characters");
        assert.strictEqual(checkCover(out, wanted(rows), "2048 bytes").omitted.length, 0);
      });
      test(`3331: ${name} block one byte over 2048 is cut, omitted line included in the cap`, () => {
        const rows = paddedTo(MAX + 1, unit);
        const out = render(rows);
        assert.ok(bytes(out) <= MAX, `${bytes(out)} bytes`);
        assert.ok(!out.includes("\uFFFD"), out);
        assert.ok(checkCover(out, wanted(rows), "2049 bytes").omitted.length > 0, out);
      });
    }
    test("3331: every cap from the full size down keeps the whole output within it", () => {
      const rows = [...many("HARD", 2), ...many("WARN", 5, 10)];
      const full = bytes(render(rows, { maxBytes: NO_CAP }));
      for (const max of [full - 1, full - 60, full - 150, full - 250]) {
        const out = render(rows, { maxBytes: max });
        assert.ok(bytes(out) <= max, `${bytes(out)} bytes > ${max}`);
        assert.ok(checkCover(out, wanted(rows), `cap ${max}`).omitted.length > 0, out);
      }
    });
  }

  function minimalForms() {
    const ROWS = [...many("HARD", 2), ...many("REF", 1, 5), ...many("WARN", 3, 10)];
    for (const level of [undefined, "pml2"]) {
      test(`3331: the minimal form (${level || "no level"}) keeps the HARD lines and names every other row`, () => {
        const { omitted, details } = checkCover(render(ROWS, { maxBytes: 0, keepHard: true, level }), wanted(ROWS), "minimal form");
        assert.deepStrictEqual(details.map((x) => x.id).sort(), ["HARD-0", "HARD-1"]);
        assert.strictEqual(omitted.length, 4);
      });
    }
    test("3331: keepHard under a cap the HARD lines overrun still names every WARN row", () => {
      const rows = [...many("HARD", 4), ...many("WARN", 3, 10)];
      assert.deepStrictEqual(checkCover(render(rows, { maxBytes: 300, keepHard: true }), wanted(rows), "keepHard 300").omitted.map((x) => x.kind), ["WARN", "WARN", "WARN"]);
    });
  }

  function everyKpiBroken() {
    const KPIS = shippedSets().pop().kpis;
    const rowsOf = (kindAt) => KPIS.map((k, i) => rowOf(kindAt(i), i, { kpi_id: k.id, unit: k.unit, cadence: k.cadence, owner_pm: k.owner_pm, value: 99999.9, baseline: 99999.9 }));
    for (const [name, kindAt] of [["HARD", () => "HARD"], ["WARN", () => "WARN"], ["half HARD, half WARN", (i) => (i % 2 ? "HARD" : "WARN")]]) {
      test(`3331: every KPI of the newest set broken (${name}): none is lost within 2048 bytes or a tighter cap`, () => {
        const rows = rowsOf(kindAt);
        assert.ok(rows.length > 0, "fixture: the set has KPIs");
        for (const opts of [{}, { level: "pml2" }, { maxBytes: 1200 }]) {
          const out = render(rows, opts);
          assert.ok(bytes(out) <= (opts.maxBytes || MAX), `${JSON.stringify(opts)}: ${bytes(out)} bytes`);
          const { omitted } = checkCover(out, wanted(rows), JSON.stringify(opts));
          const overruns = bytes(render(rows, { ...opts, maxBytes: NO_CAP })) > (opts.maxBytes || MAX);
          assert.strictEqual(omitted.length > 0, overruns, out);
        }
      });
    }
  }

  return { cap, unmeasuredCount, omittedLine, boundary, minimalForms, everyKpiBroken };
};
