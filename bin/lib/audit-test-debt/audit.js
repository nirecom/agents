"use strict";
// bin/lib/audit-test-debt/audit.js — one test debt audit run (#2488), after bin/audit-test-debt took the
// lock: fresh checkout, the whole suite through the test abstract node, a re-run of each FAIL, the
// xfail / heavy / long verdicts, the next ledger (printed as a diff), its PR unless --dry-run, then the
// local state (last-run, last-ok.tsv). A run with a column-0 HIT changes nothing. Output names only
// repo-relative paths, never a host name or an absolute path.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const ledgerLib = require("../test-debt-ledger");
const { TEST_TIME } = require("../../../hooks/lib/size-limits");
const { prepare } = require("./checkout");
const { runSuiteFor, rerunFailed } = require("./run");
const { parseRunOutput, passPaths } = require("./lines");
const { judgeXfail } = require("./judge-xfail");
const { parseHeavyJudge, judgeHeavy } = require("./judge-heavy");
const { judgeLong } = require("./judge-long");
const { prsForRange, initialRange, short } = require("./attribution");
const { fingerprintOf, assignGroups } = require("./group");
const { nextLedger, ledgerDiff } = require("./update");
const { publish } = require("./pr");

const LEDGER_REL = "tests/test-debt-ledger.tsv";
const MAX_BUFFER = 512 * 1024 * 1024;

function git(args, { cwd } = {}) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: MAX_BUFFER, windowsHide: true });
  return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || String(r.error || "") };
}

// launch — the local test compute node's spawn of tests/run-all.sh; output is captured, never echoed.
function launch(req) {
  return spawnSync("bash", [req.script].concat(req.args || []), { cwd: req.cwd, env: Object.assign({}, process.env, req.env),
    encoding: "utf8", maxBuffer: MAX_BUFFER, timeout: req.timeoutMs, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
}

// redact(text, dirs) — text without the checkout, repo and state paths (they name the user and the host).
function redact(text, dirs) {
  let t = String(text);
  for (const d of dirs.filter(Boolean)) for (const f of [d, d.replace(/\\/g, "/")]) t = t.split(f).join("<dir>");
  return t;
}

const readText = (f) => { try { return fs.readFileSync(f, "utf8"); } catch { return null; } };

function readLedger(checkoutDir) {
  const text = readText(path.join(checkoutDir, LEDGER_REL));
  return text === null ? [] : ledgerLib.parse(text);
}

// last-ok.tsv rows: kind<TAB>path<TAB>sha — the last audit that saw the path clean (xfail: PASS,
// heavy: measured and not HARD).
function readLastOk(file) {
  const m = new Map();
  for (const l of (readText(file) || "").split(/\r?\n/)) {
    const [kind, p, sha] = l.split("\t");
    if (kind && p && /^[0-9a-f]{7,40}$/.test(sha || "")) m.set(`${kind}\t${p}`, sha);
  }
  return m;
}

function heavyRowsFor(p, run, text) {
  const all = new Set(passPaths(text, p.checkout).concat(run.fail.map((f) => f.path), run.xfail.map((x) => x.path),
    run.xpass.map((x) => x.path), run.timeout));
  if (all.size === 0) return [];
  const pf = path.join(p.root, "heavy-paths.txt");
  fs.writeFileSync(pf, [...all].sort().join("\n") + "\n");
  const r = spawnSync("bash", [path.join(__dirname, "heavy.sh").replace(/\\/g, "/"), p.checkout, p.durations, pf],
    { encoding: "utf8", maxBuffer: MAX_BUFFER, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  return r.status === 0 ? parseHeavyJudge(r.stdout) : [];
}

// audit({repoDir, node, paths, dryRun, fileTimeout, tan, forgeOf, out}) -> exit code.
function audit({ repoDir, node, paths: p, dryRun, fileTimeout, tan, forgeOf, out }) {
  const { sha: head, base } = prepare({ repoDir, stateCheckout: p.checkout, git });
  fs.mkdirSync(p.durations, { recursive: true });
  const res = runSuiteFor({ checkoutDir: p.checkout, durations: p.durations, fileTimeout, node: tan, launch });
  if (!res || res.error) throw new Error(`the suite did not run: ${res && res.error ? res.error.code || "error" : "no result"}`);
  const text = String(res.stdout || "");
  const run = parseRunOutput(text, p.checkout);
  if (run.hits.length > 0) {
    out(`run invalid: ${run.hits.length} HIT line(s) in the run-all output; ledger and state left unchanged`);
    for (const h of run.hits) out(`  ${redact(h, [p.checkout, repoDir, p.root])}`);
    return 1;
  }
  const timedOut = new Set(run.timeout);
  fs.rmSync(p.logs, { recursive: true, force: true });
  fs.mkdirSync(p.logs, { recursive: true });
  const rerun = rerunFailed({ checkoutDir: p.checkout, failing: run.fail.map((f) => f.path).filter((x) => !timedOut.has(x)),
    node: tan, logdir: p.logs, timeout: fileTimeout });

  const ledger = readLedger(p.checkout);
  const lastRun = (readText(p.lastRun) || "").trim().split(/\s+/)[0] || null;
  const lastOk = readLastOk(p.lastOk);
  const since = (kind, file) => (lastOk.has(`${kind}\t${file}`) ? `${short(lastOk.get(`${kind}\t${file}`))}..${short(head)}` : null);
  const prsFor = (range) => prsForRange(range, { git, cwd: p.checkout });
  const newRange = initialRange({ kind: "xfail", lastRun, head });

  const xr = judgeXfail({ ledger, node, run, rerun, newRange, rangeFor: (f) => since("xfail", f), prsFor });
  const norm = { root: p.checkout, baseWt: p.checkout };
  assignGroups(xr.newPins.map((x) => ({ entry: x.entry, fingerprint: safeFingerprint(x.resDir, norm) })));

  const heavyRows = heavyRowsFor(p, run, text);
  const heavy = judgeHeavy({ ledger, node, run, heavyRows, newRange, prsFor,
    rangeFor: (f, row) => since("heavy", f) || initialRange({ kind: "heavy", lastRun, head,
      samples: row ? row.samples : TEST_TIME.minHardSamples, minSamples: TEST_TIME.minHardSamples, judgedBefore: false }) }).entries;

  const oldLong = new Map(ledger.filter((e) => e.kind === "long" && e.node === node).map((e) => [e.path, e]));
  const long = judgeLong({ repoDir: p.checkout, node, git }).entries.map((e) => {
    const old = oldLong.get(e.path);
    return old ? Object.assign(e, { range: old.range, prs: old.prs }) : Object.assign(e, { prs: prsFor(e.range) });
  });

  const next = nextLedger(ledger, { node, xfail: xr.entries, heavy, long });
  const v = ledgerLib.validate(next.ledger);
  if (!v.ok) throw new Error(`the next test debt ledger is invalid: ${v.errors.join("; ")}`);
  for (const r of xr.reports) out(`${r.type}: ${r.path}`);
  const diff = ledgerDiff(ledger, next.ledger);
  out(`test debt ledger diff (test compute node ${node}, ${short(head)}):`);
  for (const l of diff.length ? diff : ["(no change)"]) out(`  ${l}`);

  if (dryRun) out("dry run: nothing pushed");
  else {
    const r = publish({ checkoutDir: p.checkout, node, base, ledgerRel: LEDGER_REL, ledgerText: ledgerLib.serialize(next.ledger),
      changed: next.changed, forge: forgeOf(repoDir), git });
    out(r.message);
  }
  writeState(p, head, text, heavyRows, lastOk, run);
  return 0;
}

function safeFingerprint(resDir, norm) {
  try { return fingerprintOf(resDir, norm); } catch { return null; }
}

function writeState(p, head, text, heavyRows, lastOk, run) {
  const failed = new Set(run.fail.map((f) => f.path).concat(run.xfail.map((x) => x.path)));
  for (const f of passPaths(text, p.checkout)) if (!failed.has(f)) lastOk.set(`xfail\t${f}`, head);
  for (const r of heavyRows) {
    if (r.tier !== "HARD" && r.tier !== "?" && Number(r.samples) >= TEST_TIME.minHardSamples) lastOk.set(`heavy\t${r.path}`, head);
  }
  const rows = [...lastOk].map(([k, sha]) => `${k}\t${sha}`).sort();
  fs.writeFileSync(p.lastOk, rows.length ? rows.join("\n") + "\n" : "");
  fs.writeFileSync(p.lastRun, `${head}\n`);
}

module.exports = { audit, git, redact, LEDGER_REL };
