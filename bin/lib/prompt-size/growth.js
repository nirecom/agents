"use strict";
// Growth of the weighted prompt size between two commits.
//   compareVersions({ root, base, commit, tiers, baseTiers, weights })   the comparison itself, also for C-WPS
//   selectRow(rows, measuredAt)   the C-WPS ledger row to reproduce, or null

const { promptSizes, renamedFrom } = require("./sizes");

const KPI_ID = "C-WPS";
const COMMIT_ID = /^[0-9a-f]{40,64}$/;

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function hasTrack({ track }) {
  return isObject(track) && isObject(track.weights) && isObject(track.tiers)
    && COMMIT_ID.test(track.compared_base) && COMMIT_ID.test(track.commit);
}

// measuredAt in epoch milliseconds, or null for the newest measured row; rows come oldest first.
function selectRow(rows, measuredAt) {
  const usable = rows.filter((row) => row.kpi_id === KPI_ID && row.status === "measured" && hasTrack(row)
    && (measuredAt === null || Date.parse(row.measured_at) === measuredAt));
  return usable.length > 0 ? usable[usable.length - 1] : null;
}

const own = (map, key) => (Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined);

// tiers: { path: tier }, a renamed file under its new path. Both versions are weighted with the same tier, except
// a file in baseTiers (same keys), whose base version has that tier: it became or stopped being always loaded.
// A renamed file is one row; a new or deleted one is compared with 0.
function compareVersions({ root, base, commit, tiers, baseTiers = {}, weights }) {
  const before = promptSizes(root, base);
  const after = promptSizes(root, commit);
  const oldPathOf = renamedFrom(root, base, commit);
  const pairs = [...after.keys()].map((file) => {
    const old = oldPathOf.get(file);
    return { file, old: old !== undefined && before.has(old) ? old : file };
  });
  const paired = new Set(pairs.map((pair) => pair.old));
  for (const file of before.keys()) if (!paired.has(file)) pairs.push({ file, old: file });

  const weightOf = (tier, file) => {
    const weight = own(weights, tier);
    if (!Number.isFinite(weight)) throw new Error(`no weight is recorded for ${file}`);
    return weight;
  };
  const rows = pairs.map(({ file, old }) => {
    const tier = own(tiers, file);
    const baseTier = own(baseTiers, file) ?? tier;
    const [weight, baseWeight] = [weightOf(tier, file), weightOf(baseTier, file)];
    const baseChars = before.get(old) || 0;
    const chars = after.get(file) || 0;
    const weightedDiff = chars * weight - baseChars * baseWeight;
    return { file, baseChars, chars, diff: chars - baseChars, tier, weight, baseTier, baseWeight, weightedDiff };
  });
  rows.sort((a, b) => b.weightedDiff - a.weightedDiff || (a.file < b.file ? -1 : 1));
  const total = (chars, weight) => rows.reduce((acc, row) => acc + row[chars] * row[weight], 0);
  return { rows, baseTotal: total("baseChars", "baseWeight"), commitTotal: total("chars", "weight") };
}

module.exports = { selectRow, compareVersions };
