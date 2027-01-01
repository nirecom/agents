"use strict";
// Old KPI values in the state-free duties parts (partsOf), for tests/hooks/feature-3383-d-ois-line.js (#3383).
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("./fixture");
const N = require("../feature-3019-pm-instructions/world");

const { K, dOis } = F;
const AUTO = { keys: { RUN_QCD_KPI: "auto" } };
const daysAgo = (d) => new Date(Date.parse(F.NOW) - d * 86400000).toISOString();
const rows = [dOis(), K.ledgerRow({ kpi_id: "X-OLD", measured_at: daysAgo(10) })];
const STALE = /^unmeasured: .*X-OLD\(stale\)/m;

function partsCases() {
  const md = path.join(F.TMP, "parts-md", "duties.md");
  N.writeDuties(md, N.fixtureMd());
  const partsOf = (h) => {
    const got = F.probe(h, { call: "parts" }, { [N.MD_ENV]: md });
    const text = got.parts.map((p) => p.text).join("\n");
    assert.ok(text.includes(N.mark(N.byKey("pm", "session-start"))), "premise: the duties are in the parts");
    return { set: got.set, text };
  };

  const TABLE = [
    ["another PC in the record", { lastRead: "other" }, false],
    ["RUN_QCD_KPI off", { keys: { RUN_QCD_KPI: "off" } }, false],
    ["RUN_QCD_KPI auto, this PC in the record with a PML2 PM", { ...AUTO, level: "pml2" }, true],
    ["RUN_QCD_KPI auto, this PC in the record with a PML1 PM", { ...AUTO, level: "pml1" }, false],
    ["an empty record", { lastRead: "empty" }, true],
  ];
  for (const [name, o, want] of TABLE) {
    test(`duties parts: ${name} -> old values are ${want ? "listed" : "not listed"}`, () => {
      const { text } = partsOf(F.host({ rows, ...o }));
      assert.strictEqual(STALE.test(text), want, text.slice(0, 800));
    });
  }

  const RECORDS = [
    ["an empty record", { lastRead: "empty" }],
    ["RUN_QCD_KPI auto and a PML2 PM in the record", { ...AUTO, level: "pml2" }],
    ["RUN_QCD_KPI auto and a PML1 PM in the record", { ...AUTO, level: "pml1" }],
    ["RUN_QCD_KPI auto and an empty record", { ...AUTO, lastRead: "empty" }],
  ];
  for (const [name, o] of RECORDS) {
    test(`duties parts: the set stays the same while the PM state files change: ${name}`, () => {
      const h = F.host({ rows, ...o });
      const steps = [
        ["no PM", () => {}],
        ["a PML1 PM", () => F.seedPm(h)],
        ["a PML2 PM", () => F.seedPm(h, { pml2: true })],
        ["a broken PM state file", () => fs.writeFileSync(path.join(h.pins.WORKFLOW_STATE_DIR, `${F.P.uuid(0x3383ffff)}.json`), "{ broken")],
      ];
      const sets = steps.map(([step, change]) => { change(); return [step, partsOf(h).set]; });
      assert.match(sets[0][1], /^[0-9a-f]{12}$/);
      assert.deepStrictEqual(sets, sets.map(([step]) => [step, sets[0][1]]));
    });
  }
}

module.exports = { partsCases };
