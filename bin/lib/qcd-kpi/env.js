"use strict";
// `.env` overrides of a KPI's lines: QCD_<ID>_<WARN|HARD>_<ABS|RATIO|TARGET>=<number> replaces that term's
// number (ratio: tolerance; abs, target: value), with every `-` of the id written `_` (QCD_D_OIS_WARN_RATIO).
// One term per kind per line keeps the name unique; set.js rejects two ids sharing one name.
const { readDefaultEnvFile } = require("../../../hooks/lib/load-env");
const { RENAMES } = require("../../../hooks/lib/qcd-kpi/rename");

const FIELD = { abs: "value", ratio: "tolerance", target: "value" };
const LINES = ["warn", "hard"];
const OVERRIDE_RE = /^QCD_.+_(ABS|RATIO|TARGET)$/;
const OLD_LINE = { SOFT: "WARN", HARD: "HARD" };

const envStem = (id) => `QCD_${String(id).replace(/-/g, "_")}`;
const envName = (id, line, kind) => `${envStem(id)}_${String(line).toUpperCase()}_${String(kind).toUpperCase()}`;

// applyEnvOverrides(row, envMap) -> a new row; the input row is never mutated.
function applyEnvOverrides(row, envMap) {
  const out = JSON.parse(JSON.stringify(row));
  const env = envMap || {};
  for (const line of LINES) {
    for (const t of out[line] || []) {
      const raw = env[envName(row.id, line, t.kind)];
      if (raw === undefined || String(raw).trim() === "") continue;
      const n = Number(raw);
      if (Number.isFinite(n) && FIELD[t.kind]) t[FIELD[t.kind]] = n;
    }
  }
  return out;
}

// oldFormHint(name) -> the new name of a pre-#3328 QCD_<old id>_<SOFT|HARD>_<kind> name, else null.
function oldFormHint(name) {
  for (const [oldId, newId] of Object.entries(RENAMES)) {
    const m = new RegExp(`^QCD_${oldId}_(SOFT|HARD)_(ABS|RATIO|TARGET)$`).exec(name);
    if (m) return envName(newId, OLD_LINE[m[1]], m[2]);
  }
  return null;
}

// envWarnings(envMap, kpis) -> one stderr line per QCD_*_<ABS|RATIO|TARGET> name no term of kpis reads.
function envWarnings(envMap, kpis) {
  const owned = new Set();
  for (const k of kpis || []) for (const line of LINES) for (const t of k[line] || []) if (FIELD[t.kind]) owned.add(envName(k.id, line, t.kind));
  return Object.keys(envMap || {}).filter((n) => OVERRIDE_RE.test(n) && !owned.has(n)).sort().map((n) => {
    const hint = oldFormHint(n);
    return hint ? `qcd-kpi: .env ${n} is an old name and is ignored; rename it to ${hint}` : `qcd-kpi: .env ${n} matches no KPI of the set and is ignored`;
  });
}

// loadEnvMap() -> the config .env that readDefaultEnvFile resolves; process.env is not read.
const loadEnvMap = () => readDefaultEnvFile();

module.exports = { applyEnvOverrides, envStem, envName, envWarnings, loadEnvMap };
