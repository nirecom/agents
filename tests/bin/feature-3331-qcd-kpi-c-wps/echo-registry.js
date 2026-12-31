"use strict";
// Source registry of tests/bin/feature-3331-qcd-kpi-c-wps.js. No case markers.
// ECHO holds { <source>: result }. Each source returns its result, with the time left and the previous value it was given.

const results = JSON.parse(process.env.ECHO);
const echo = (result) => ({
  measure: (ctx) => ({
    ...result,
    components: { left: Number(ctx.deadline) - Date.now(), prev: ctx.prev ? ctx.prev.value : "none" },
  }),
});

module.exports = Object.fromEntries(Object.entries(results).map(([name, result]) => [name, echo(result)]));
