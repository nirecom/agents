"use strict";
// bin/lib/jev-replay/header-mode.js — mode header (#2985 D9): past Jev inputs (sha256 match, no
// `point:` header line yet) sent to Jev only, "without" (the file as it is) and "with" (the D1
// judgment header lines after `stage:`), runs 1..n each. complexity-judge and outline-skip decide
// D9; detail-skip is measured the same way as a reference. The working checkout's registry and
// adapters are used: only the header lines differ between the two variants. Never calls claude.

const path = require("path");

const REPO = path.resolve(__dirname, "..", "..", "..");
const { registryEntry } = require(path.join(REPO, "hooks", "lib", "jev", "registry.js"));
const { hasPointLine, insertHeaderLines, loadDecisions, collectInputs } = require("./inputs");
const { readRows, pendingRuns, appendRow } = require("./results");
const { jevClient } = require("./jev");
const { headerShift } = require("./metrics");

const DECIDING_POINTS = Object.freeze(["complexity-judge", "outline-skip"]);
const REFERENCE_POINTS = Object.freeze(["detail-skip"]);
const POINTS = DECIDING_POINTS.concat(REFERENCE_POINTS);
const VARIANTS = Object.freeze(["without", "with"]);

function selectHeaderInputs(opts) {
  const { decisions } = loadDecisions(opts.log);
  const { usable, counts } = collectInputs(decisions, (r) => POINTS.includes(r.point) && Boolean(registryEntry(r.point)));
  const items = usable.filter((u) => !hasPointLine(u.text));
  return { items, counts: Object.assign({}, counts, { has_point_line: usable.length - items.length }) };
}

// D9 rows per point: [{id, key, without: [p], with: [p]}] from the output's header lines.
function shiftRows(rows) {
  const byPoint = {};
  const acc = new Map();
  for (const r of rows) {
    if (r.mode !== "header" || !VARIANTS.includes(r.variant) || !POINTS.includes(r.point)) continue;
    for (const [key, p] of Object.entries(r.p)) {
      const id = `${r.point}\u0000${r.input_sha256}\u0000${key}`;
      if (!acc.has(id)) {
        const row = { id: r.input_sha256, key, without: [], with: [] };
        acc.set(id, row);
        (byPoint[r.point] = byPoint[r.point] || []).push(row);
      }
      if (typeof p === "number") acc.get(id)[r.variant].push(p);
    }
  }
  return byPoint;
}

const fmt = (x) => (typeof x === "number" ? String(Math.round(x * 1e6) / 1e6) : String(x));

// Prints the D9 figures per point and key; d9_pass covers the deciding points only.
function printShift(rows, out) {
  const byPoint = shiftRows(rows);
  let pass = true;
  let measured = 0;
  for (const point of POINTS) {
    const entry = registryEntry(point);
    const res = headerShift(byPoint[point] || [], entry.confidence_threshold_by_answer);
    for (const [key, m] of Object.entries(res)) {
      for (const f of ["n", "noise", "medianD", "overNoise", "overNoiseRate", "flipped", "boundary", "pass"]) {
        out.kv(`shift_${point}_${key}_${f}`, fmt(m[f]));
      }
      if (DECIDING_POINTS.includes(point)) { measured++; pass = pass && m.pass; }
    }
  }
  out.kv("d9_pass", measured === 0 ? "none" : pass ? "1" : "0");
}

async function runHeader(opts, overrides, out) {
  const { items, counts } = selectHeaderInputs(opts);
  const client = jevClient(overrides);
  const tally = { runs_appended: 0, jev_failed: 0 };
  for (const it of items) {
    const point = it.decision.point;
    const entry = registryEntry(point);
    const adapter = require(entry.adapter);
    const pending = pendingRuns(opts.out, VARIANTS.map((variant) => ({ input_sha256: it.sha256, variant })), opts.runs);
    for (const pr of pending) {
      const state = pr.variant === "with" ? insertHeaderLines(it.text, point, entry.target) : it.text;
      const j = await client.ask(entry, adapter, state);
      if (j.status !== "ok") { tally.jev_failed++; out.err(`jev-replay: Jev ${j.status} for ticket ${it.decision.ticket}`); continue; }
      appendRow(opts.out, {
        input_sha256: it.sha256, ticket: it.decision.ticket, session: it.decision.session_id, point, stage: it.decision.stage,
        mode: "header", variant: pr.variant, run: pr.run, p: j.p,
      });
      tally.runs_appended++;
    }
  }
  out.kv("inputs", items.length);
  for (const [k, v] of Object.entries(counts)) out.kv(k, v);
  for (const [k, v] of Object.entries(tally)) out.kv(k, v);
  printShift(readRows(opts.out), out);
  return tally.jev_failed > 0 ? 1 : 0;
}

function summarizeHeader(opts, out) {
  const { items, counts } = selectHeaderInputs(opts);
  out.kv("inputs", items.length);
  for (const [k, v] of Object.entries(counts)) out.kv(k, v);
  printShift(readRows(opts.out), out);
  return 0;
}

module.exports = { POINTS, DECIDING_POINTS, selectHeaderInputs, shiftRows, runHeader, summarizeHeader };
