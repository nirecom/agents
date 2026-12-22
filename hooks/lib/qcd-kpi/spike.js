"use strict";
// QCD-KPI spike result (#3328 S11): `qcd-kpi backfill` writes <logDir>/qcd-kpi-spike.json
// ({computed_at, day, spikes, data_short}) after it fills the daily store <logDir>/qcd-kpi-daily.jsonl; the PM
// injection reads it here and never runs gh / git. This file owns both file names.

const fs = require("fs");
const path = require("path");
const { resolveLogDir } = require("../jsonl-rotating-log");
const { RANK, formatNumber } = require("./display");

const SPIKE_FILE = "qcd-kpi-spike.json";
const DAILY_FILE = "qcd-kpi-daily.jsonl";
const STALE_MS = 2 * 24 * 3600 * 1000;

const spikePath = () => path.join(resolveLogDir(), SPIKE_FILE);
const dailyPath = () => path.join(resolveLogDir(), DAILY_FILE);

const num = (v) => formatNumber(v) ?? "n/a";

// partText(p) -> `<kpi>[.<sub>] ↑<value> (UCL <ucl>)` or `↓<value> (LCL <lcl>)`.
function partText(p) {
  const label = p.sub ? `${p.kpi}.${p.sub}` : p.kpi;
  return p.direction === "down" ? `${label} ↓${num(p.value)} (LCL ${num(p.lcl)})` : `${label} ↑${num(p.value)} (UCL ${num(p.ucl)})`;
}

// readSpike(now) -> {stale, parts: [{text, rank}], dataShort}. A missing or corrupt file, or one computed over 2 days
// before now, is stale. parts come worse side first, each side in file order.
function readSpike(now) {
  const stale = { stale: true, parts: [], dataShort: 0 };
  let raw;
  try {
    raw = fs.readFileSync(spikePath(), "utf8");
  } catch (_e) {
    return stale;
  }
  let v;
  try { v = JSON.parse(raw); } catch (_e) { return stale; }
  const at = v && typeof v.computed_at === "string" ? Date.parse(v.computed_at) : NaN;
  if (!Number.isFinite(at) || !Array.isArray(v.spikes) || (now || new Date()).getTime() - at > STALE_MS) return stale;
  const valid = v.spikes.filter((p) => p && typeof p.kpi === "string");
  const parts = [...valid.filter((p) => p.worse), ...valid.filter((p) => !p.worse)]
    .map((p) => ({ text: partText(p), rank: p.worse ? RANK.spikeWorse : RANK.spikeBetter }));
  return { stale: false, parts, dataShort: Number.isFinite(v.data_short) ? v.data_short : 0 };
}

// spikeLine(texts, dataShort) -> `spike: <parts>[ ; data-short=N]`, or null when there is neither.
function spikeLine(texts, dataShort) {
  if (!texts.length && !dataShort) return null;
  const short = dataShort ? `data-short=${dataShort}` : "";
  if (!texts.length) return `spike: ${short}`;
  return `spike: ${texts.join(", ")}${short ? ` ; ${short}` : ""}`;
}

module.exports = { SPIKE_FILE, DAILY_FILE, STALE_MS, spikePath, dailyPath, partText, readSpike, spikeLine };
