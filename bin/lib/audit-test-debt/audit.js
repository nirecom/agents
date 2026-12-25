"use strict";
// bin/lib/audit-test-debt/audit.js — one test debt audit run (#2488), after bin/audit-test-debt took the
// lock: the skip when origin's HEAD already has a complete audit marker (unless --force / --full), a fresh
// checkout, the run's mode (generation.js: a full generation or a delta run, #3291), its target paths
// (targets.js) in batches through the test abstract node (not yet observed first, under the run deadline),
// a re-run of each FAIL, the xfail / heavy / long verdicts on the observed paths only, the next ledger
// (printed as a diff, with the reason of each removal), its publish with the audit trailers unless --dry-run, then the
// local state (observed.tsv, not-run.txt, last-marker and flaky-streak.tsv's counts only after a publish; its resets, last-run, last-ok.tsv). A run with a
// column-0 HIT changes nothing. Output names only repo-relative paths, never a host name or an absolute path.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const ledgerLib = require("../test-debt-ledger");
const { TEST_TIME } = require("../../../hooks/lib/size-limits");
const { prepare } = require("./checkout");
const { runSuiteFor, runSuiteBatches, rerunFailed, WATCHDOG_MS } = require("./run");
const { parseRunOutput, passPaths, observedPaths, seenPaths, relTo } = require("./lines");
const { parsePlan, orderPaths } = require("./batch");
const { readMarkers, decideRun, completeGeneration } = require("./generation");
const { selectTargets, changedTests } = require("./targets");
const { readObserved, writeObserved, auditComplete } = require("./observed");
const { REQUIRED_NIGHTS, localDate, readStreaks, writeStreaks, nightStreaks } = require("./flaky-streak");
const { treeFiles, isMissing } = require("./missing-files");
const { judgeXfail, unsafeCase } = require("./judge-xfail");
const { parseHeavyJudge, judgeHeavy } = require("./judge-heavy");
const { judgeLong } = require("./judge-long");
const { prsForRange, initialRange, short } = require("./attribution");
const { fingerprintOf, assignGroups } = require("./group");
const { nextLedger, ledgerDiff } = require("./update");
const { publishAudit, branchLedger, branchOf, trailerText } = require("./pr");
const { bashPath } = require("../bash-path");

const LEDGER_REL = "tests/test-debt-ledger.tsv";
const MAX_BUFFER = 512 * 1024 * 1024;

// git(args, {cwd, env}) — env is laid over process.env (origin-access.js adds GIT_TERMINAL_PROMPT=0).
function git(args, { cwd, env, timeout } = {}) {
  const r = spawnSync("git", args, { cwd, env: env ? Object.assign({}, process.env, env) : undefined, encoding: "utf8",
    maxBuffer: MAX_BUFFER, windowsHide: true, timeout });
  return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || String(r.error || "") };
}

// launch — the local test compute node's spawn of tests/run-all.sh; output is captured, never echoed.
function launch(req) {
  return spawnSync(bashPath(), [req.script].concat(req.args || []), { cwd: req.cwd, env: Object.assign({}, process.env, req.env),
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
  const r = spawnSync(bashPath(), [path.join(__dirname, "heavy.sh").replace(/\\/g, "/"), p.checkout, p.durations, pf],
    { encoding: "utf8", maxBuffer: MAX_BUFFER, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  return r.status === 0 ? parseHeavyJudge(r.stdout) : [];
}

const readLines = (f) => (readText(f) || "").split(/\r?\n/).filter(Boolean);

// targetsOf(...) -> the plan paths this run runs, in run order. A new generation has observed nothing yet, so its
// observations count as empty (a same-second row before the run must not hide a path).
function targetsOf({ p, run, plan, observed, base, head, node, git, selectLaunch }) {
  const genObserved = run.fresh ? new Map() : observed;
  // No forge: a branch merged into base has an empty delta, open PR or not, and a dry run reaches no forge.
  const { latest } = branchLedger({ git, cwd: p.checkout, base, ledgerRel: LEDGER_REL, branch: branchOf(node), forge: null });
  // Origin = HEAD has no change to relate; the tool would read the working tree instead.
  const changed = run.fresh || run.origin === head ? [] : changedTests({ checkoutDir: p.checkout, sha: run.origin, launch: selectLaunch });
  const paths = selectTargets({ planPaths: plan.paths, observed: genObserved, genStartEpoch: run.full.started, changed,
    ledger: latest, node, notRun: readLines(p.notRun) });
  return { genObserved, paths: orderPaths(paths, genObserved, run.full.started) };
}

// listPlan(p, fileTimeout, tan) -> {paths, hits}: the checkout-relative paths of run-all --print-plan --all.
function listPlan(p, fileTimeout, tan) {
  const res = runSuiteFor({ checkoutDir: p.checkout, durations: p.durations, fileTimeout, node: tan, launch,
    args: ["--print-plan", "--all"] });
  if (!res || res.error) throw new Error(`the suite did not run: ${res && res.error ? res.error.code || "error" : "no result"}`);
  const text = String(res.stdout || "");
  const hits = parseRunOutput(text).hits;
  if (hits.length > 0) return { paths: [], hits };
  if (res.status !== 0) {
    const tail = stderrTail(redact(String(res.stderr || ""), [p.checkout, p.root]));
    throw new Error(`the plan listing failed: run-all --print-plan exited ${res.status}${tail ? `; stderr tail: ${tail}` : ""}`);
  }
  const rel = relTo(p.checkout);
  return { paths: [...new Set(parsePlan(text).map(rel))], hits };
}

const TAIL_LINES = 10;
const TAIL_CHARS = 1500;
// stderrTail(text) -> its last 10 non-trailing lines, cut to the last 1500 characters; "" when blank.
function stderrTail(text) {
  const lines = String(text).replace(/\s+$/, "").split(/\r?\n/);
  const tail = lines.slice(-TAIL_LINES).join("\n");
  return tail.length > TAIL_CHARS ? tail.slice(-TAIL_CHARS) : tail;
}

// ensureIdentity(checkoutDir, git) — the audit commit needs a committer; a scheduled run may have none (no
// global git identity), so the audit's own checkout then gets a local one. A configured identity is kept.
function ensureIdentity(checkoutDir, git) {
  for (const v of ["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"]) {
    if (git(["var", v], { cwd: checkoutDir }).status === 0) continue;
    git(["config", "user.name", "test debt audit"], { cwd: checkoutDir });
    git(["config", "user.email", "test-debt-audit@localhost.invalid"], { cwd: checkoutDir });
    return;
  }
}

function invalidRun(hits, dirs, out) {
  out(`run invalid: ${hits.length} HIT line(s) in the run-all output; ledger and state left unchanged`);
  for (const h of hits) out(`  ${redact(h, dirs)}`);
  return 1;
}

// audit({repoDir, node, paths, dryRun, fileTimeout, force, full, tan, forgeOf, out, git, selectLaunch}) -> exit
// code; git (default the module's own) runs every git call of the run, selectLaunch (default launch) starts
// bin/select-tests.sh.
function audit({ repoDir, node, paths: p, dryRun, fileTimeout, force, full, tan, forgeOf, out, git = gitDefault,
  selectLaunch = launch }) {
  const startedAt = Date.now();
  const markers = readMarkers({ repoDir, node, git, lastMarkerFile: p.lastMarker });
  const tip = markers.tip;
  if (!force && !full && tip && tip.complete && markers.originHead && tip.head === markers.originHead) {
    out(`already audited ${short(tip.head)}; nothing to do`);
    return 0;
  }
  const { sha: head, base } = prepare({ repoDir, stateCheckout: p.checkout, git });
  const dirs = [p.checkout, repoDir, p.root];
  fs.mkdirSync(p.durations, { recursive: true });
  const gen = decideRun({ markers, full, git, cwd: p.checkout, head, runStartEpoch: Math.floor(startedAt / 1000) });
  const plan = listPlan(p, fileTimeout, tan);
  if (plan.hits.length > 0) return invalidRun(plan.hits, dirs, out);
  const observed = readObserved(p.observed);
  const targets = targetsOf({ p, run: gen, plan, observed, base, head, node, git, selectLaunch });
  out(`${gen.mode === "delta" ? `delta run from ${short(gen.origin)}` : `full generation (${gen.fresh ? "new" : "continued"})`}: `
    + `${targets.paths.length} of ${plan.paths.length} path(s)`);
  const batches = runSuiteBatches({ checkoutDir: p.checkout, durations: p.durations, fileTimeout, node: tan, launch,
    paths: targets.paths });
  if (batches.aborted !== null) throw new Error(`run-all exited ${batches.aborted}; the run is aborted and nothing is published`);
  const text = batches.completed.map((c) => c.stdout).join("\n");
  const run = parseRunOutput(text, p.checkout);
  if (run.hits.length > 0) return invalidRun(run.hits, dirs, out);
  const runObserved = [...new Set(observedPaths(run))];
  const runSeen = [...new Set(seenPaths(run))];
  const timedOut = new Set(run.timeout);
  const ledger = readLedger(p.checkout);
  const flakyPaths = ledger.filter((e) => e.kind === "xfail" && e.node === node && e.state === "flaky").map((e) => e.path);
  const night = nightStreaks({ streaks: readStreaks(p.flakyStreak), paths: flakyPaths, run, date: localDate(startedAt) });
  // Written before anything below can fail: a reset must survive a run that publishes nothing.
  writeStreaks(p.flakyStreak, night.resetOnly);
  fs.rmSync(p.logs, { recursive: true, force: true });
  fs.mkdirSync(p.logs, { recursive: true });
  const rerun = rerunFailed({ checkoutDir: p.checkout, failing: run.fail.map((f) => f.path).filter((x) => !timedOut.has(x)),
    node: tan, logdir: p.logs, timeout: fileTimeout, until: startedAt + WATCHDOG_MS });

  const lastOk = readLastOk(p.lastOk);
  const since = (kind, file) => (lastOk.has(`${kind}\t${file}`) ? `${short(lastOk.get(`${kind}\t${file}`))}..${short(head)}` : null);
  const prsFor = (range) => prsForRange(range, { git, cwd: p.checkout });
  const doneHead = gen.full.doneHead === "none" ? null : gen.full.doneHead;
  const fallbackFor = (f) => (observed.has(f) ? observed.get(f).sha : doneHead);
  const newRange = initialRange({ kind: "xfail", lastRun: doneHead, head });

  const xr = judgeXfail({ ledger, node, run, rerun, newRange, due: night.due, prsFor,
    rangeFor: (f) => since("xfail", f) || initialRange({ kind: "xfail", lastRun: fallbackFor(f), head }) });
  const norm = { root: p.checkout, baseWt: p.checkout };
  assignGroups(xr.newPins.map((x) => ({ entry: x.entry, fingerprint: safeFingerprint(x.resDir, norm) })));

  const heavyRows = heavyRowsFor(p, run, text);
  const heavy = judgeHeavy({ ledger, node, run, heavyRows, newRange, prsFor,
    rangeFor: (f, row) => since("heavy", f) || initialRange({ kind: "heavy", lastRun: fallbackFor(f), head,
      samples: row ? row.samples : TEST_TIME.minHardSamples, minSamples: TEST_TIME.minHardSamples, judgedBefore: true }) }).entries;

  const oldLong = new Map(ledger.filter((e) => e.kind === "long" && e.node === node).map((e) => [e.path, e]));
  const long = judgeLong({ repoDir: p.checkout, node, git }).entries.map((e) => {
    const old = oldLong.get(e.path);
    return old ? Object.assign(e, { range: old.range, prs: old.prs }) : Object.assign(e, { prs: prsFor(e.range) });
  });

  // Only the paths this run observed are re-judged; a not-run path keeps its row. long is judged from the
  // whole tree, so it replaces every long row of this node.
  const observedBy = { xfail: runObserved, heavy: heavyRows.map((r) => r.path).concat(run.timeout) };
  // Base and branch-delta rows never passed pinCases' check, so an unsafe case is dropped here; the case
  // itself is never printed (it may hold the host name), and each path once across publish retries.
  const dropped = new Set();
  // The paths the last nextOf call found missing; main's rows count too, as an unmerged branch already lacks them.
  let missing = new Set();
  const nextOf = (latest, baseRev) => {
    const files = treeFiles({ git, cwd: p.checkout, rev: baseRev });
    missing = new Set(ledger.concat(latest).filter((e) => isMissing(e, files)).map((e) => e.path));
    const n = nextLedger(latest, { xfail: xr.entries, heavy, long }, node, observedBy).ledger.filter((e) => {
      if (isMissing(e, files)) return false;
      if (!unsafeCase(String(e.case || ""))) return true;
      if (!dropped.has(e.path)) { dropped.add(e.path); out(`dropped unsafe case: ${e.path}`); }
      return false;
    });
    const v = ledgerLib.validate(n);
    if (!v.ok) throw new Error(`the next test debt ledger is invalid: ${v.errors.join("; ")}`);
    return n;
  };
  const next = nextOf(ledger, head);
  const printRemovals = () => {
    for (const f of [...night.due].sort()) out(`removed flaky: ${f} (${REQUIRED_NIGHTS} consecutive PASS)`);
    for (const f of [...missing].sort()) out(`removed: ${f} (no such file)`);
  };
  for (const r of xr.reports) out(`${r.type}: ${r.path}`);
  // A dropped row's removal line would carry its unsafe case; the dropped line above already names it.
  const printDiff = (diff) => {
    out(`test debt ledger diff (test compute node ${node}, ${short(head)}):`);
    const shown = diff.filter((l) => !unsafeCase(l));
    for (const l of shown.length ? shown : ["(no change)"]) out(`  ${l}`);
  };
  printDiff(ledgerDiff(ledger, next));
  if (batches.notRun.length > 0) out(`not run: ${batches.notRun.length} (rotated to the next run)`);
  const complete = auditComplete({ planPaths: plan.paths, observed, runObserved: runSeen, head });
  const nextFull = completeGeneration({ planPaths: plan.paths, runSeen: new Set(runSeen), observed: targets.genObserved,
    full: gen.full, head });

  if (dryRun) {
    printRemovals();
    out("dry run: nothing pushed");
    writeState(p, head, text, heavyRows, lastOk, run);
    return 0;
  }
  ensureIdentity(p.checkout, git);
  const marker = { head, complete, notRun: batches.notRun.length, full: nextFull };
  const r = publishAudit(Object.assign({ checkoutDir: p.checkout, node, base, ledgerRel: LEDGER_REL, nextOf,
    forge: forgeOf(repoDir), git }, marker));
  out(r.message);
  if (!r.pushed) {
    printDiff(r.diff || []);
    return 1;
  }
  // From the published attempt, not the preview above: a file may have reached the base during the run.
  printRemovals();
  writeStreaks(p.flakyStreak, night.advanced);
  writeObserved(p.observed, runSeen, head, Math.floor(Date.now() / 1000));
  fs.writeFileSync(p.notRun, batches.notRun.length ? batches.notRun.join("\n") + "\n" : "");
  fs.writeFileSync(p.lastMarker, `${trailerText(marker)}\n`);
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

const gitDefault = git;

module.exports = { audit, git, redact, LEDGER_REL };
