"use strict";
// `.env` overrides of a KPI's lines: QCD_<ID>_<SOFT|HARD>_<ABS|RATIO|TARGET>=<number> replaces that term's
// number (ratio: tolerance; abs, target: value). One term per kind per line keeps the name unique.
const { readDefaultEnvFile } = require("../../../hooks/lib/load-env");

const FIELD = { abs: "value", ratio: "tolerance", target: "value" };

// applyEnvOverrides(row, envMap) -> a new row; the input row is never mutated.
function applyEnvOverrides(row, envMap) {
  const out = JSON.parse(JSON.stringify(row));
  const env = envMap || {};
  for (const line of ["soft", "hard"]) {
    for (const t of out[line] || []) {
      const raw = env[`QCD_${row.id}_${line.toUpperCase()}_${String(t.kind).toUpperCase()}`];
      if (raw === undefined || String(raw).trim() === "") continue;
      const n = Number(raw);
      if (Number.isFinite(n) && FIELD[t.kind]) t[FIELD[t.kind]] = n;
    }
  }
  return out;
}

// loadEnvMap() -> the config .env that readDefaultEnvFile resolves; process.env is not read.
const loadEnvMap = () => readDefaultEnvFile();

module.exports = { applyEnvOverrides, loadEnvMap };
