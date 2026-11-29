"use strict";
// bin/lib/jev-report-aggregate/step-keys.js — the step x key section of bin/jev-report (#3172):
// over the v2 decisions of one point in the last N days, per step and key how many records judged
// the key (it has a probability) and intervened on it (it is in final.keys), the unjudged records
// (probabilities null) per direction, and the intervened records as (ts, session_id, step).
// Point-independent: keys come from the records' probabilities, never from an adapter.

const { isObj, own, bump } = require("./util");

const DEFAULT_DAYS = 14;
const DAY_MS = 86400000;

const directionOf = (r) => (isObj(r.final) && typeof r.final.direction === "string" ? r.final.direction : "-");
const finalKeys = (r) => (isObj(r.final) && Array.isArray(r.final.keys) ? r.final.keys : []);
const stepOf = (r) => (typeof r.step === "string" && r.step ? r.step : "-");

// aggregateStepKeys(decisions, {days, direction, key, now}) -> {days, steps, unjudged, intervened}.
function aggregateStepKeys(decisions, { days = DEFAULT_DAYS, direction = null, key = null, now = Date.now() } = {}) {
  const since = now - days * DAY_MS;
  const steps = Object.create(null);
  const unjudged = Object.create(null);
  const intervened = [];
  for (const r of decisions) {
    const t = Date.parse(r.ts);
    if (!Number.isFinite(t) || t < since) continue;
    if (direction !== null && directionOf(r) !== direction) continue;
    const probs = isObj(r.jev) && isObj(r.jev.probabilities) ? r.jev.probabilities : null;
    if (!probs) { bump(unjudged, directionOf(r)); continue; }
    const step = stepOf(r);
    const adopted = finalKeys(r);
    let hit = false;
    for (const k of Object.keys(probs)) {
      if (key !== null && k !== key) continue;
      // An unmappable key keeps its name with a null probability: it was not judged.
      if (typeof probs[k] !== "number" || !Number.isFinite(probs[k])) continue;
      const row = own(steps, step) ? steps[step] : (steps[step] = Object.create(null));
      const cell = own(row, k) ? row[k] : (row[k] = { judged: 0, intervened: 0 });
      cell.judged += 1;
      if (adopted.includes(k)) { cell.intervened += 1; hit = true; }
    }
    if (hit) intervened.push({ ts: r.ts, session_id: r.session_id, step: r.step });
  }
  return { days, steps: plain(steps), unjudged: Object.assign({}, unjudged), intervened };
}

function plain(steps) {
  const out = {};
  for (const s of Object.keys(steps)) out[s] = Object.assign({}, steps[s]);
  return out;
}

// Every C0/C1 control character, DEL and the two Unicode line separators print as "?".
const unsafe = (c) => c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029;
const safe = (v) => Array.from(String(v === undefined || v === null ? "-" : v), (ch) => (unsafe(ch.codePointAt(0)) ? "?" : ch)).join("");

function formatStepKeys(section) {
  const out = [`== step x key (last ${section.days} days) ==`];
  const steps = Object.keys(section.steps);
  if (!steps.length) out.push("  no judged records");
  for (const s of steps) {
    for (const k of Object.keys(section.steps[s])) {
      const c = section.steps[s][k];
      out.push(`  ${safe(s)} ${safe(k)} judged=${c.judged} intervened=${c.intervened}`);
    }
  }
  const unjudged = Object.keys(section.unjudged);
  out.push(`unjudged: ${unjudged.map((d) => `${safe(d)}=${section.unjudged[d]}`).join(" ") || "-"}`);
  out.push(`intervened: ${section.intervened.length}`);
  for (const x of section.intervened) out.push(`  ${safe(x.ts)} ${safe(x.session_id)} ${safe(x.step)}`);
  return out;
}

module.exports = { DEFAULT_DAYS, aggregateStepKeys, formatStepKeys };
