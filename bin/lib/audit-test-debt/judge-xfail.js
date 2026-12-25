"use strict";
// bin/lib/audit-test-debt/judge-xfail.js — the xfail verdicts of one test debt audit run (#2488).
// - FAIL reproduced on its one re-run: pinned, per FAIL case of the re-run's cases.tsv, or (file) when
//   there is no case record or a failure outside any case ("-" in fail-details.tsv).
// - FAIL not reproduced: flaky (file), count +1, the range start kept.
// - XPASS unpins exactly its own entry; a pinned XFAIL stays as it is.
// - A due path (flaky-streak.js) loses its flaky rows, never a pinned one.
// - TIMEOUT files belong to the heavy judgment; UNRUNNABLE is reported, never ledgered.
// - One column-0 HIT makes the whole run invalid: no entries at all.
const os = require("node:os");
const { readSide } = require("../run-tests-baseline-compare/records");
const { caseError } = require("../test-debt-ledger");

const FILE = "(file)";
const TIMEOUT_EXIT = 124;
const MIN_HOST_LEN = 4;
const keyOf = (p, c) => `${p}\t${c}`;

// unsafeCase(name) — a case name the published ledger must not carry: an absolute path, a control char or this host's name.
function unsafeCase(name) {
  if (caseError(name)) return true;
  const host = os.hostname().toLowerCase();
  return host.length >= MIN_HOST_LEN && name.toLowerCase().includes(host);
}

// pinCases(resDir) — the cases a reproduced failure pins.
function pinCases(resDir) {
  let side;
  try { side = readSide(resDir); } catch { return [FILE]; }
  const outside = side.lines.some(([name]) => name === "-" || name === "");
  if (!side.recorded || outside || side.failCases.size === 0) return [FILE];
  const names = [...side.failCases];
  if (names.some(unsafeCase)) return [FILE];
  return names.sort();
}

function base(node, p, c, range) {
  return { kind: "xfail", node, path: p, case: c, state: "pinned", range, prs: "-", group: "-", flaky: "0", value: "-" };
}

// judgeXfail({ledger, node, run, rerun, newRange, due?, rangeFor?, prsFor?}) -> {invalid, entries, reports, newPins}.
// rangeFor(path) gives a record-based range start (last-ok); prsFor(range) the attribution of a new entry.
function judgeXfail({ ledger, node, run, rerun = {}, newRange, due = new Set(), rangeFor = () => null, prsFor = () => "-" }) {
  const reports = (run.unrunnable || []).map((p) => ({ type: "unrunnable", path: p }));
  if ((run.hits || []).length > 0) return { invalid: true, entries: null, reports, newPins: [] };
  const cur = new Map();
  for (const e of ledger) {
    if (e.kind !== "xfail" || e.node !== node || (e.state === "flaky" && due.has(e.path))) continue;
    cur.set(keyOf(e.path, e.case), Object.assign({}, e));
  }
  for (const x of run.xpass || []) cur.delete(keyOf(x.path, x.case));
  const timedOut = new Set(run.timeout || []);
  const newPins = [];
  for (const f of run.fail || []) {
    if (timedOut.has(f.path)) continue;
    const rr = rerun[f.path];
    if (!rr || rr.exit === null || rr.exit === undefined || rr.exit === TIMEOUT_EXIT) {
      reports.push({ type: "not-rerun", path: f.path });
      continue;
    }
    const start = rangeFor(f.path) || newRange;
    if (rr.exit === 0) {
      const k = keyOf(f.path, FILE);
      const old = cur.get(k);
      const e = old || Object.assign(base(node, f.path, FILE, start), { prs: prsFor(start) });
      if (!old || old.state === "flaky") {
        e.state = "flaky";
        e.flaky = String(Number(e.flaky || 0) + 1);
      }
      cur.set(k, e);
      continue;
    }
    for (const c of pinCases(rr.resDir)) {
      const k = keyOf(f.path, c);
      const old = cur.get(k);
      if (old) {
        cur.set(k, Object.assign(old, { state: "pinned" }));
        continue;
      }
      const e = Object.assign(base(node, f.path, c, start), { prs: prsFor(start) });
      cur.set(k, e);
      newPins.push({ entry: e, resDir: rr.resDir });
    }
  }
  return { invalid: false, entries: [...cur.values()], reports, newPins };
}

module.exports = { judgeXfail, pinCases, unsafeCase };
