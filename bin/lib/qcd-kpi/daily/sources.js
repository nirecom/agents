"use strict";
// The daily series catalog of #3328 S8: seriesList(ctx) with ctx {gh, git, now, roots[, env]} -> one entry per
// series {kpi, sub, good, restorableFrom(now), fetch({from, to})}. fetch answers every local day of the range as
// {day, value}; value null is a missing day. A KPI's good direction and formula come from the newest shipped set;
// the D-OIS / Q-XFD in/out pairs are flows (in: good down, out: good up). restorableFrom names the first day the
// source can still answer (null: any day); backfill stores the days before it as unrestorable.
const SET = require("../set");
const { dayRange, dayShift, localDay } = require("./day");
const G = require("./sources-gh");
const S = require("./sources-session");

// fill(r, map, empty) -> [{day, value}] over every day of r; a day absent from map reads empty.
const fill = (r, map, empty) => dayRange(r.from, r.to).map((day) => ({ day, value: map.has(day) ? map.get(day) : empty }));

function seriesList(ctx) {
  const set = SET.shippedSets().pop();
  const row = (id) => (set && set.kpis.find((k) => k.id === id)) || {};
  const q = G.makeQuery(ctx);
  const entry = (kpi, sub, o) => ({
    kpi, sub: sub || null, good: o.good || row(kpi).good || "down",
    restorableFrom: o.restorableFrom || (async () => null),
    fetch: async (r) => fill(r, await o.read(r), o.empty === undefined ? 0 : o.empty),
  });
  const formula = (id) => row(id).formula || {};
  return [
    entry("D-OIS", "in", { good: "down", read: (r) => G.issuesOpened(q, r) }),
    entry("D-OIS", "out", { good: "up", read: (r) => G.issuesClosed(q, r) }),
    entry("Q-XFD", "in", { good: "down", read: (r) => G.xfailDelta(q, r, "in"), restorableFrom: () => G.ledgerStart(q) }),
    entry("Q-XFD", "out", { good: "up", read: (r) => G.xfailDelta(q, r, "out"), restorableFrom: () => G.ledgerStart(q) }),
    entry("Q-CFR", null, { read: (r) => G.fixPrs(q, r) }),
    entry("Q-ROP", null, { read: (r) => G.reopens(q, r) }),
    // The concern ledgers hold only their current state, so a past day cannot be measured again.
    entry("Q-ORC", null, { read: (r) => G.openConcernMerges(q, r), restorableFrom: async (now) => dayShift(localDay(now || ctx.now), -1) }),
    entry("D-TTR", null, { read: (r) => G.incidentHours(q, r), empty: null }),
    entry("D-CLT", null, { read: (r) => G.leadHours(q, r), empty: null }),
    entry("C-TCR", null, { read: (r) => G.testCodeRatio(q, r), empty: null }),
    entry("C-UWT", null, { read: (r) => S.userWaits(ctx, r), empty: null }),
    entry("C-RTT", null, { read: async (r) => S.tokenShare(ctx, r, formula("C-RTT")), empty: null }),
    entry("C-RTR", null, { read: async (r) => S.stepReentries(ctx, r, formula("C-RTR")), empty: null }),
    entry("C-RCT", null, { read: async (r) => S.testTokenShare(ctx, r, formula("C-RCT")), restorableFrom: async (now) => S.launchLedgerStart(ctx, now || ctx.now), empty: null }),
    entry("PR", "merged", { good: "up", read: (r) => G.mergedNotes(q, r), empty: [] }),
  ];
}

module.exports = { seriesList };
