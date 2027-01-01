"use strict";
// Fixture (no case markers) of the QCD-KPI block tests. #3383: a block carries the no-ledger, stale and WARN/HARD lines
// only on the PC expected to measure, and its first line after the header always speaks of D-OIS.
const fs = require("node:fs");
const path = require("node:path");

const PC = "3383aaaa-0000-4000-8000-000000000001";
const AT = "2026-12-01T00:00:00.000Z";
// The env that, with expectHere(home), makes measurementExpected true.
const ON = { RUN_QCD_KPI: "on" };

// expectHere(home) -> home, whose .agents/cron-jobs/ names this PC as the one that measures.
function expectHere(home) {
  const dir = path.join(home, ".agents", "cron-jobs");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "pc-identifier.json"), JSON.stringify({ v: 1, id: PC, created_at: AT }) + "\n");
  const record = { v: 1, pc: PC, pm: { id: "pm-seedaaaaaa", level: "pml2" }, at: AT };
  fs.writeFileSync(path.join(dir, "last-read.json"), JSON.stringify({ v: 1, repo: "o/r", state: "record", record, read_at: AT }) + "\n");
  return home;
}

// isDOis(line) -> true for the always-present D-OIS line: not the KPI list line, not a ledger row's detail line. Its
// wording belongs to tests/hooks/feature-3383-d-ois-line.js.
const isDOis = (line) => /D-OIS/.test(String(line)) && !/^KPIs \(/.test(line) && !/^D-OIS (WARN|HARD)(?: [^ ]+)? value=/.test(line);
// restOf(out) -> the block's lines without its D-OIS line; throws when that line is not right after the header.
function restOf(out) {
  const [header, dOis, ...rest] = String(out).split("\n");
  if (!isDOis(dOis)) throw new Error(`the line after the header is not the D-OIS line: ${out}`);
  return [header, ...rest];
}

module.exports = { ON, expectHere, isDOis, restOf };
