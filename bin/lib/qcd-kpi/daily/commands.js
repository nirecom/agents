"use strict";
// The daily subcommands of bin/qcd-kpi (#3328 S9/S12/S13): `backfill` fills the daily store and the spike file
// through the real gh / git, `trend` renders the store as one HTML page and `report` prints the uncapped pml2
// block. trend and report read local files only and never launch gh or git. env {runner, roots, env} comes from
// ../cli.js: runner(cmd, ms) -> run(args) -> stdout.
const fs = require("fs");
const path = require("path");
const SET = require("../set");
const ST = require("./store");
const { backfill } = require("./backfill");
const { seriesList } = require("./sources");
const { renderTrend } = require("./trend-html");
const { resolveLogDir } = require("../../../../hooks/lib/jsonl-rotating-log");
const { renderQcdKpiBlock } = require("../../../../hooks/lib/qcd-kpi/inject");

const TREND_FILE = "qcd-kpi-trend.html";
const CALL_TIMEOUT_MS = 120000;
const firstLine = (e) => String((e && e.message) || e).split("\n")[0];

async function backfillCmd(opts, io, env) {
  const ms = Number(process.env.QCD_KPI_SOURCE_TIMEOUT_MS) > 0 ? Number(process.env.QCD_KPI_SOURCE_TIMEOUT_MS) : CALL_TIMEOUT_MS;
  const gh = env.runner("gh", ms);
  const git = env.runner("git", ms);
  const now = new Date(opts.now || Date.now());
  try {
    const series = seriesList({ gh, git, now, roots: env.roots, env: env.env });
    return await backfill({ now: now.toISOString(), days: opts.days, since: opts.since, all: opts.all, id: opts.id }, { series, git, err: io.err });
  } catch (e) {
    io.err(`qcd-kpi backfill: ${firstLine(e)}`);
    return 1;
  }
}

// goodOf(kpi, sub) -> the good direction of a stored series: the flow pairs by side, the rest from the newest set.
function goodOf() {
  const set = SET.shippedSets().pop();
  return (kpi, sub) => {
    if (sub === "in") return "down";
    if (sub === "out") return "up";
    const row = set && set.kpis.find((k) => k.id === kpi);
    return (row && row.good) || "down";
  };
}

function trendCmd(opts, io) {
  const out = path.resolve(opts.out || path.join(resolveLogDir(), TREND_FILE));
  const { rows, corrupt } = ST.read();
  fs.mkdirSync(path.dirname(out), { recursive: true });
  ST.writeAtomic(out, renderTrend(rows, goodOf(), opts.now ? new Date(opts.now) : new Date()));
  io.out(`qcd-kpi trend: ${out}${corrupt ? ` (corrupt lines skipped: ${corrupt})` : ""}`);
  return 0;
}

function reportCmd(opts, io) {
  const block = renderQcdKpiBlock(opts.now ? new Date(opts.now) : new Date(), { level: "pml2", maxBytes: Number.MAX_SAFE_INTEGER });
  io.out(block || "qcd-kpi report: nothing to report");
  return 0;
}

module.exports = { backfill: backfillCmd, trend: trendCmd, report: reportCmd, TREND_FILE };
