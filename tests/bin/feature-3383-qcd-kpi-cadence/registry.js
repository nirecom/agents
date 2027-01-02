"use strict";
// Fixture source registry of tests/bin/feature-3383-qcd-kpi-cadence.js, passed with --source-registry. FX_KPI is JSON
// {out, delayMs, values:{<formula.of>: number}}; each measurement appends one line to `out`, and a missing value is unmeasured.
const fs = require("node:fs");

const wanted = () => JSON.parse(process.env.FX_KPI);

module.exports = {
  fx3383: {
    measure: async (ctx) => {
      const { out, delayMs, values } = wanted();
      fs.appendFileSync(out, `${ctx.formula.of}\n`);
      await new Promise((r) => setTimeout(r, delayMs || 0));
      const value = values[ctx.formula.of];
      return typeof value === "number" ? { value } : { unmeasured: "fixture: no value" };
    },
  },
};
