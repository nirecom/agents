"use strict";
// bin/lib/plan-review-metrics/render.js — the md table / csv of bin/plan-review-metrics (#3077 S14).

const min = (x) => (typeof x === "number" ? x.toFixed(1) : "-");
const share = (num, den) => (den > 0 ? `${num}/${den} = ${((num / den) * 100).toFixed(1)}%` : `${num}/${den} = -`);
const sumMedian = (s) => `${min(s.sum)} / ${min(s.median)}`;

// rows(m) -> [[item, value, no-record sessions]].
function rows(m) {
  const fk = Object.entries(m.skip.falseKeys).map(([k, n]) => `${k} ${n}`).join("; ");
  const forms = Object.entries(m.skip.forms).map(([k, n]) => `${k} ${n}`).join("; ");
  return [
    ["Sessions", String(m.sessions), "0"],
    ["Rejected alternatives citing the intent", share(m.alternatives.num, m.alternatives.den), m.alternatives.missing],
    ["Upstream questions (auto-a excluded)", String(m.upstream.rows), m.upstream.missing],
    ["Re-asks: (cycle, ID) pairs asked 2+ times", String(m.upstream.reasks), m.upstream.missing],
    ["Round-1 concerns cat:copy", share(m.round1.copy, m.round1.total), m.round1.missing],
    ["Round-1 concerns tagged upstream-inconsistency", share(m.round1.tagged, m.round1.total), m.round1.missing],
    ["Round-1 concerns without cat: (unknown)", share(m.round1.unknown, m.round1.total), m.round1.missing],
    ["Light detail sessions (detail net min sum / median)", `${m.light.sessions} (${sumMedian(m.light)})`, m.light.missing],
    ["Outline net min (sum / median)", sumMedian(m.outlineNet), m.outlineNet.missing],
    ["Detail net min (sum / median)", sumMedian(m.detailNet), m.detailNet.missing],
    ["Detail-skip false keys (last record per session)", fk, m.skip.missing],
    ["Detail-skip forms (last record per session)", forms, m.skip.missing],
  ].map(([a, b, c]) => [a, b, String(c)]);
}

function renderMarkdown(m, since) {
  const out = [`# Plan review metrics (since ${since})`, "", "| Item | Value | No record (sessions) |", "|---|---|---|"];
  for (const r of rows(m)) out.push(`| ${r.join(" | ")} |`);
  return out.join("\n") + "\n";
}

const csvCell = (v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

function renderCsv(m) {
  const out = [["item", "value", "no_record"]].concat(rows(m));
  return out.map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
}

module.exports = { renderMarkdown, renderCsv };
