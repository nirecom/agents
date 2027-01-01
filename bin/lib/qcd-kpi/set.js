"use strict";
// QCD-KPI set: load, schema validation, id stability across versions, definition_hash.
// The meaning of an id is the definition_hash of its meaning fields; an id never changes meaning.
// Since #3328 the first line is `warn`; a pre-#3328 `soft` line (and activation key) is read as `warn` on load.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { canonicalId } = require("../../../hooks/lib/qcd-kpi/rename");
const { envStem } = require("./env");

const SETS_DIR = path.join(__dirname, "sets");
const MEANING_FIELDS = ["unit", "subject", "window", "formula"];
const PM_ID_RE = /^pm-[0-9a-z]+$/;
const ENUMS = { method: ["deterministic", "jev"], cadence: ["every-slot", "daily", "weekly"], good: ["down", "up"] };
const TERM_KINDS = ["abs", "ratio", "target"];
const SHAPES = ["deadline", "linear"];
const LINES = ["warn", "hard"];
const ID_FORMAT_FROM_VERSION = 3;
const ID_FORMAT_RE = /^[QCD]-[A-Z]+$/;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isStr = (v) => typeof v === "string" && v !== "";
const isDate = (v) => isStr(v) && Number.isFinite(Date.parse(v));
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// moveSoft(obj) -> a copy with `soft` renamed to `warn`; an object holding both is returned as it is, for validateSet.
function moveSoft(obj) {
  if (!isObj(obj) || !has(obj, "soft") || has(obj, "warn")) return obj;
  const out = Object.assign({}, obj, { warn: obj.soft });
  delete out.soft;
  return out;
}

function normalizeKpi(r) {
  const out = moveSoft(r);
  if (!isObj(out) || !isObj(out.activation)) return out;
  return Object.assign({}, out, { activation: moveSoft(out.activation) });
}

function loadSet(file) {
  const s = JSON.parse(fs.readFileSync(file, "utf8"));
  if (isObj(s) && Array.isArray(s.kpis)) s.kpis = s.kpis.map(normalizeKpi);
  return s;
}

// shippedSets() -> every sets/v<N>.json, oldest first.
function shippedSets() {
  return fs.readdirSync(SETS_DIR).filter((f) => /^v\d+\.json$/.test(f))
    .sort((a, b) => Number(a.slice(1, -5)) - Number(b.slice(1, -5)))
    .map((f) => loadSet(path.join(SETS_DIR, f)));
}

function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (!isObj(v)) return v;
  const out = {};
  for (const k of Object.keys(v).sort()) out[k] = canonical(v[k]);
  return out;
}

function definitionHash(row) {
  const meaning = {};
  for (const f of MEANING_FIELDS) meaning[f] = canonical(row[f] === undefined ? null : row[f]);
  return crypto.createHash("sha256").update(JSON.stringify(meaning)).digest("hex");
}

function termErrors(t, where) {
  if (!isObj(t) || !TERM_KINDS.includes(t.kind)) return [`${where}: unknown term kind ${isObj(t) ? t.kind : t}`];
  const errs = [];
  if (t.on !== undefined && !isStr(t.on)) errs.push(`${where}: on must be a non-empty string`);
  if (t.kind === "ratio" && !(isNum(t.tolerance) && t.tolerance >= 0)) errs.push(`${where}: ratio needs tolerance >= 0`);
  if (t.kind !== "ratio" && !isNum(t.value)) errs.push(`${where}: ${t.kind} needs a numeric value`);
  if (t.kind === "target") {
    if (!isDate(t.due)) errs.push(`${where}: target needs a due date`);
    if (!SHAPES.includes(t.shape)) errs.push(`${where}: target shape must be one of ${SHAPES.join("|")}`);
    if (t.start !== undefined && !(isObj(t.start) && isDate(t.start.date) && isNum(t.start.value))) errs.push(`${where}: target start needs {date, value}`);
  }
  return errs;
}

function lineErrors(line, where) {
  if (!Array.isArray(line)) return [`${where}: must be an array of terms`];
  const errs = [];
  const seen = new Set();
  line.forEach((t, i) => {
    errs.push(...termErrors(t, `${where}[${i}]`));
    if (isObj(t) && seen.has(t.kind)) errs.push(`${where}: two terms of kind ${t.kind}`);
    if (isObj(t)) seen.add(t.kind);
  });
  return errs;
}

function rowErrors(raw, i, version) {
  const at = `kpis[${i}]${raw && isStr(raw.id) ? ` (${raw.id})` : ""}`;
  if (!isObj(raw)) return [`${at}: must be an object`];
  const errs = [];
  if (has(raw, "soft") && has(raw, "warn")) errs.push(`${at}: holds both soft and warn; keep warn only`);
  if (isObj(raw.activation) && has(raw.activation, "soft") && has(raw.activation, "warn")) errs.push(`${at}: activation holds both soft and warn; keep warn only`);
  const r = normalizeKpi(raw);
  if (version >= ID_FORMAT_FROM_VERSION && isStr(r.id) && !ID_FORMAT_RE.test(r.id)) errs.push(`${at}: id ${r.id} must match ${ID_FORMAT_RE.source} from set v${ID_FORMAT_FROM_VERSION}`);
  for (const f of ["id", "title", "unit", "subject", "source"]) if (!isStr(r[f])) errs.push(`${at}: ${f} must be a non-empty string`);
  for (const f of ["window", "formula"]) if (!isObj(r[f])) errs.push(`${at}: ${f} must be an object`);
  for (const [f, allowed] of Object.entries(ENUMS)) if (!allowed.includes(r[f])) errs.push(`${at}: ${f} must be one of ${allowed.join("|")}`);
  if (!(typeof r.owner_pm === "string" && PM_ID_RE.test(r.owner_pm))) errs.push(`${at}: owner_pm must be a PM id`);
  if (!isNum(r.priority)) errs.push(`${at}: priority must be a number`);
  const b = r.baseline;
  if (!isObj(b) || !["fixed", "tracking"].includes(b.mode)) errs.push(`${at}: baseline mode must be fixed|tracking`);
  else if (b.mode === "fixed" && !isNum(b.value)) errs.push(`${at}: a fixed baseline needs a numeric value`);
  errs.push(...lineErrors(r.warn, `${at}.warn`), ...lineErrors(r.hard, `${at}.hard`));
  if (r.jev_part !== undefined && !(isObj(r.jev_part) && r.jev_part.method === "jev")) errs.push(`${at}: jev_part must be {method: "jev"}`);
  if (r.activation !== undefined) {
    if (!isObj(r.activation)) errs.push(`${at}: activation must be an object`);
    else for (const [k, conds] of Object.entries(r.activation)) {
      if (k === "soft") continue;
      if (!LINES.includes(k)) errs.push(`${at}: activation key ${k} must be ${LINES.join("|")}`);
      else if (!Array.isArray(conds) || !conds.every((c) => isObj(c) && isStr(c.kind))) errs.push(`${at}: activation.${k} must be an array of {kind}`);
    }
  }
  if (r.timeout_ms !== undefined && !(Number.isInteger(r.timeout_ms) && r.timeout_ms > 0)) errs.push(`${at}: timeout_ms must be a positive integer`);
  return errs;
}

function validateSet(set) {
  if (!isObj(set)) return { ok: false, errors: ["set must be an object"] };
  const errors = [];
  if (!(Number.isInteger(set.version) && set.version >= 1)) errors.push("version must be a positive integer");
  if (!isDate(String(set.adopted_at || ""))) errors.push("adopted_at must be a date");
  if (!Array.isArray(set.kpis)) errors.push("kpis must be an array");
  else {
    set.kpis.forEach((r, i) => errors.push(...rowErrors(r, i, set.version)));
    errors.push(...envNameErrors(set.kpis));
  }
  return { ok: errors.length === 0, errors };
}

// envNameErrors(kpis) -> one error per `.env` name stem two ids share (A-B and A_B both read QCD_A_B_*).
function envNameErrors(kpis) {
  const byStem = new Map();
  for (const r of kpis) {
    if (!isObj(r) || !isStr(r.id)) continue;
    const stem = envStem(r.id);
    byStem.set(stem, (byStem.get(stem) || []).concat(r.id));
  }
  return [...byStem].filter(([, ids]) => ids.length > 1).map(([stem, ids]) => `.env name ${stem}_* is shared by ids ${ids.join(", ")}`);
}

// sets oldest first; ids compare through canonicalId, so a rename pair is one id. Rule 1: no duplicate id in one
// version. Rule 2: a reused id keeps the meaning it had in every earlier version. Rule 3 (an id may return after
// vanishing) follows from comparing all versions.
function validateIdStability(sets) {
  const errors = [];
  const meaning = new Map();
  for (const s of sets) {
    const seen = new Set();
    for (const r of (s && Array.isArray(s.kpis) ? s.kpis : [])) {
      const id = canonicalId(r.id);
      const named = id === r.id ? id : `${id} (${r.id})`;
      if (seen.has(id)) errors.push(`v${s.version}: duplicate id ${named}`);
      seen.add(id);
      const h = definitionHash(r);
      const first = meaning.get(id);
      if (!first) meaning.set(id, { h, version: s.version });
      else if (first.h !== h) errors.push(`v${s.version}: id ${named} changed meaning since v${first.version} (unit, subject, window or formula)`);
    }
  }
  return { ok: errors.length === 0, errors };
}

module.exports = {
  SETS_DIR, MEANING_FIELDS, ID_FORMAT_FROM_VERSION, loadSet, shippedSets, definitionHash, validateSet, validateIdStability,
};
