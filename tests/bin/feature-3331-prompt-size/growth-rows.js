"use strict";
// C-WPS ledger rows of tests/bin/feature-3331-prompt-size.js, and the reader of the `growth` output.
// ROW1 compares the first two fixture commits, ROW2 the last two. No case markers.

const assert = require("node:assert/strict");
const { V1, COMMIT1, COMMIT2, COMMIT3, table } = require("./world");

const ALPHA = "skills/alpha/SKILL.md";
const WEIGHTS = { always: 100, high: 10, low: 1 };
const DAY1 = "2026-04-01T18:00:00.123Z";
const DAY2 = "2026-04-02T18:00:00.456Z";
const TIERS1 = {
  ...Object.fromEntries(Object.keys(V1).map((file) => [file, "low"])),
  "CLAUDE.md": "always", "rules/top.md": "always", [ALPHA]: "high", "agents/writer.md": "high",
};
// The renamed file is recorded under its new path only; the deleted one keeps its entry.
const { "agents/helper.md": _renamed, ...KEPT } = TIERS1;
const TIERS2 = { ...KEPT, "agents/assist.md": "high", "skills/fresh/SKILL.md": "high" };

const kpiRow = (measured_at, fields) => ({
  kpi_id: "C-WPS", kpi_set_version: 5, definition_hash: "h", status: "measured", measured_at, value: 1, components: {}, ...fields,
});
const track = (compared_base, commit, tiers, weights = WEIGHTS) =>
  ({ track: { commit, compared_base, next_base: compared_base, weights, threshold: 20, tiers } });
const ROW1 = kpiRow(DAY1, track(COMMIT1, COMMIT2, TIERS1));
const ROW1_OTHER_WEIGHTS = kpiRow(DAY1, track(COMMIT1, COMMIT2, TIERS1, { always: 50, high: 4, low: 2 }));
const ROW2 = kpiRow(DAY2, track(COMMIT2, COMMIT3, TIERS2));
const UNMEASURED = kpiRow("2026-04-03T18:00:00.000Z", { status: "unmeasured", value: null, reason: "fetch failed" });

// path, base_chars, chars, diff, tier, weight, weighted_diff of ROW1.
const DIFF1 = [
  ["skills/_shared/frag.md", 30, 730, 700, "low", 1, 700],
  ["rules/top.md", 20, 25, 5, "always", 100, 500],
  [ALPHA, 100, 130, 30, "high", 10, 300],
  ["agents/writer.md", 300, 280, -20, "high", 10, -200],
];

function growth(state, extra = []) {
  const { facts, rows } = table(["growth", ...extra], { state });
  const changed = rows.filter((r) => r.path !== "total" && r.diff !== 0)
    .map((r) => [r.path, r.base_chars, r.chars, r.diff, r.tier, r.weight, r.weighted_diff]);
  return { facts, changed };
}

function assertSummary(facts, base, commit, baseTotal, total, percent) {
  assert.deepEqual([facts.base, facts.commit, Number(facts.base_total), Number(facts.commit_total)], [base, commit, baseTotal, total]);
  assert.ok(Math.abs(Number(facts.growth_percent) - percent) < 0.006, `growth_percent=${facts.growth_percent}`);
}

module.exports = { ALPHA, DAY1, DAY2, kpiRow, ROW1, ROW1_OTHER_WEIGHTS, ROW2, UNMEASURED, DIFF1, growth, assertSummary };
