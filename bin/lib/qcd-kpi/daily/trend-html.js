"use strict";
// `qcd-kpi trend` page (#3328 S12): one self-contained HTML of the daily store (./store.js), inline SVG only, so it
// opens from disk with no network. One chart per series from the store's oldest day; XmR outliers (./xmr.js) carry
// class "outlier"; every point's <title> holds its day, value and the PRs merged that day. D-OIS adds the weekly
// in / out sums (Monday start) and the running balance of in - out from the oldest day.
const { xmr } = require("./xmr");
const { dayRange, dayShift } = require("./day");
const { formatNumber } = require("../../../../hooks/lib/qcd-kpi/display");

const W = 900;
const H = 160;
const PAD = 30;
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const num = (v) => formatNumber(v) ?? String(v);
const label = (k) => (k.sub ? `${k.kpi}.${k.sub}` : k.kpi);
const NOTE_KPI = "PR";

// scale(values, days) -> {x(i), y(v)} over the chart box; a flat series sits mid-height.
function scale(values, days) {
  const lo = Math.min(0, ...values);
  const hi = Math.max(lo + 1, ...values);
  return {
    x: (i) => PAD + (days.length > 1 ? (i * (W - 2 * PAD)) / (days.length - 1) : (W - 2 * PAD) / 2),
    y: (v) => H - PAD - ((v - lo) * (H - 2 * PAD)) / (hi - lo),
  };
}

const svg = (body) => `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`
  + `<rect class="frame" x="0" y="0" width="${W}" height="${H}"/>${body}</svg>`;

// seriesChart(key, rows, days, good, notes) -> the chart of one series; rows are its stored rows.
function seriesChart(key, rows, days, good, notes) {
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const pts = days.map((d, i) => ({ d, i, r: byDay.get(d) })).filter((p) => p.r && p.r.status === "measured" && typeof p.r.value === "number");
  const sc = scale(pts.map((p) => p.r.value), days);
  const line = pts.map((p) => `${sc.x(p.i).toFixed(1)},${sc.y(p.r.value).toFixed(1)}`).join(" ");
  const dots = pts.map((p) => {
    const x = xmr(rows, p.d, good);
    const cls = !x.short && x.direction ? "pt outlier" : "pt";
    const limits = x.short ? "" : ` UCL=${num(x.ucl)} LCL=${num(x.lcl)}`;
    return `<circle class="${cls}" cx="${sc.x(p.i).toFixed(1)}" cy="${sc.y(p.r.value).toFixed(1)}" r="3">`
      + `<title>${esc(`${p.d} ${label(key)}=${num(p.r.value)}${limits}${notes(p.d)}`)}</title></circle>`;
  }).join("");
  return `<h2>${esc(label(key))}</h2>${svg(`<polyline class="line" points="${line}"/>${dots}`)}`;
}

// mondayOf(day) -> the Monday starting day's week.
function mondayOf(day) {
  const [y, m, d] = day.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return dayShift(day, -((dow + 6) % 7));
}

// flowChart(inRows, outRows, days) -> D-OIS weekly in / out bars and the running balance line. A day with no measured
// value is not a zero day: its week's title counts it and the balance has no point there.
function flowChart(inRows, outRows, days) {
  const val = (rows) => new Map(rows.filter((r) => typeof r.value === "number").map((r) => [r.day, r.value]));
  const vin = val(inRows);
  const vout = val(outRows);
  const known = (d) => vin.has(d) && vout.has(d);
  const weeks = new Map();
  for (const d of days) {
    const w = weeks.get(mondayOf(d)) || { in: 0, out: 0, gaps: 0 };
    w.in += vin.get(d) || 0;
    w.out += vout.get(d) || 0;
    if (!known(d)) w.gaps += 1;
    weeks.set(mondayOf(d), w);
  }
  let bal = 0;
  const balance = days.map((d) => { bal += (vin.get(d) || 0) - (vout.get(d) || 0); return bal; });
  const wk = [...weeks];
  const top = Math.max(1, ...wk.flatMap(([, w]) => [w.in, w.out]));
  const bw = (W - 2 * PAD) / Math.max(1, wk.length);
  const bars = wk.map(([mon, w], i) => {
    const h = (v) => (v * (H - 2 * PAD)) / top;
    const x = PAD + i * bw;
    const gaps = w.gaps ? ` (${w.gaps} days not measured)` : "";
    const t = `<title>${esc(`week ${mon} in=${num(w.in)} out=${num(w.out)}${gaps}`)}</title>`;
    return `<g class="week">${t}<rect class="in" x="${x.toFixed(1)}" y="${(H - PAD - h(w.in)).toFixed(1)}" width="${(bw / 2 - 1).toFixed(1)}" height="${h(w.in).toFixed(1)}"/>`
      + `<rect class="out" x="${(x + bw / 2).toFixed(1)}" y="${(H - PAD - h(w.out)).toFixed(1)}" width="${(bw / 2 - 1).toFixed(1)}" height="${h(w.out).toFixed(1)}"/></g>`;
  }).join("");
  const sc = scale(balance, days);
  const pts = days.map((d, i) => ({ d, i })).filter((p) => known(p.d));
  const dots = pts.map(({ d, i }) => `<circle class="bal" cx="${sc.x(i).toFixed(1)}" cy="${sc.y(balance[i]).toFixed(1)}" r="2"><title>${esc(`${d} balance=${num(balance[i])}`)}</title></circle>`).join("");
  const line = pts.map(({ i }) => `${sc.x(i).toFixed(1)},${sc.y(balance[i]).toFixed(1)}`).join(" ");
  return `<h2>D-OIS weekly in / out</h2>${svg(bars)}<h2>D-OIS balance (in - out)</h2>${svg(`<polyline class="line" points="${line}"/>${dots}`)}`;
}

const STYLE = "body{font-family:sans-serif;margin:16px}h2{font-size:14px;margin:16px 0 4px}.frame{fill:#fff;stroke:#ccc}"
  + ".line{fill:none;stroke:#36c;stroke-width:1.5}.pt{fill:#36c}.outlier{fill:#d22;r:5}.in{fill:#e88}.out{fill:#6b6}.bal{fill:#555}";

// renderTrend(rows, goodOf, now) -> the HTML text; rows are the store's last row per key, goodOf(kpi, sub) the good
// direction of a series.
function renderTrend(rows, goodOf, now) {
  const all = rows.filter((r) => typeof r.day === "string").map((r) => r.day).sort();
  const days = all.length ? dayRange(all[0], all[all.length - 1]) : [];
  const prs = new Map(rows.filter((r) => r.kpi === NOTE_KPI && Array.isArray(r.value)).map((r) => [r.day, r.value]));
  const notes = (d) => (prs.get(d) || []).map((p) => ` #${p.number} ${p.title}`).join(";");
  const keys = new Map();
  for (const r of rows.filter((x) => x.kpi !== NOTE_KPI)) {
    const k = `${r.kpi}\0${r.sub || ""}`;
    if (!keys.has(k)) keys.set(k, { kpi: r.kpi, sub: r.sub || null, rows: [] });
    keys.get(k).rows.push(r);
  }
  const ordered = [...keys.values()].sort((a, b) => label(a).localeCompare(label(b)));
  const charts = ordered.map((k) => seriesChart(k, k.rows, days, goodOf(k.kpi, k.sub), notes)).join("\n");
  const ois = (sub) => (keys.get(`D-OIS\0${sub}`) || { rows: [] }).rows;
  const flow = keys.has("D-OIS\0in") || keys.has("D-OIS\0out") ? flowChart(ois("in"), ois("out"), days) : "";
  const span = days.length ? `${days[0]} .. ${days[days.length - 1]}` : "no data";
  return `<!doctype html>\n<html><head><meta charset="utf-8"><title>QCD-KPI trend</title><style>${STYLE}</style></head><body>\n`
    + `<h1>QCD-KPI daily trend</h1><p>${esc(span)}; generated ${esc(new Date(now).toISOString())}</p>\n${flow}\n${charts}\n</body></html>\n`;
}

module.exports = { renderTrend, mondayOf };
