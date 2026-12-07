"use strict";
// Fixture source registry of tests/bin/feature-3228-qcd-kpi-cli.js, passed with --source-registry. No case
// markers. Shape under test: {<source name>: {measure(ctx)}}. Values come from the JSON file named by
// QCD_FX_VALUES ({<formula.key>: <measure result>}); fx-ctx writes the ctx it received to QCD_FX_CTX_OUT.
const fs = require("node:fs");

const values = () => JSON.parse(fs.readFileSync(process.env.QCD_FX_VALUES, "utf8"));

// QCD_FX_APPEND_FAIL=<id,...>: the ledger append of those ids returns {ok:false} (a full disk, say).
if (process.env.QCD_FX_APPEND_FAIL) {
  const ledger = require("../../../hooks/lib/qcd-kpi/ledger");
  const real = ledger.appendRow;
  const failing = new Set(process.env.QCD_FX_APPEND_FAIL.split(","));
  ledger.appendRow = (row) => (failing.has(row.kpi_id) ? { ok: false, error: "ENOSPC" } : real(row));
}

module.exports = {
  "fx-value": { measure: (ctx) => values()[ctx.formula.key] },
  "fx-async": { measure: async (ctx) => values()[ctx.formula.key] },
  "fx-throws": { measure: () => { throw new Error("fx boom"); } },
  "fx-unmeasured": { measure: () => ({ unmeasured: "fx no data" }) },
  "fx-hang": { measure: () => new Promise(() => {}) },
  // Blocks the event loop past the source timeout (QCD_FX_BUSY_MS), then makes a synchronous git call.
  "fx-sync-slow": {
    measure: (ctx) => {
      const until = Date.now() + Number(process.env.QCD_FX_BUSY_MS || 2000);
      while (Date.now() < until) { /* busy */ }
      ctx.git(["--version"]);
      return { value: 1 };
    },
  },
  "fx-ctx": {
    measure: (ctx) => {
      const seen = { now: ctx.now instanceof Date ? ctx.now.toISOString() : String(ctx.now), window: ctx.window, formula: ctx.formula, gh: typeof ctx.gh };
      fs.writeFileSync(process.env.QCD_FX_CTX_OUT, JSON.stringify(seen));
      return { value: 1 };
    },
  },
};
